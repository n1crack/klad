import type { Tree } from '../tree.js'
import type { LayoutFn, LayoutOptions, LayoutResult } from './types.js'

/**
 * Stacked children: a tidy tree whose bottom levels are drawn as short
 * columns of cards instead of one long row.
 *
 * A parent with twenty reports costs twenty card widths on a plain tidy tree,
 * and almost all of them are leaves — people with nobody under them. An org
 * chart printed on paper does not draw that row: it lists the team in a column
 * or three under their manager, with a guide line down the side. This is that.
 *
 * How it fits into `tidy` without touching the algorithm: every stacked
 * parent (a "head") is handed to the tidy pass with ONE child in place of its
 * team — a box the size of the block of columns. Tidy separates and centres
 * that box exactly as it would any other subtree, row by row, so siblings,
 * cousins and roots keep their spacing guarantees and a closed neighbour can
 * still sit right beside the head's card; the block is then filled in
 * afterwards, inside the room tidy left for it. A chart where nothing stacks
 * never reaches any of this — `layoutStacked` hands straight back to tidy.
 *
 * Inside a block, a child that has children of its own and is open lists them
 * under itself, indented, in the same column — a file list in miniature. That
 * is the one answer that keeps a toggle local: opening someone lengthens their
 * own column and moves nobody else sideways.
 */

/**
 * `LayoutOptions.stack`: which nodes stack their children, and into how many
 * rows.
 */
export interface StackLayout {
  /**
   * Per node, in the index space of the tree being laid out: the most columns
   * its children may be split into, or `0` for "this node does not stack".
   * Only read for a node that has children and is not itself inside a stack.
   */
  columns: Uint8Array
  /**
   * How many cards a column holds before the next one starts. The children
   * are then spread evenly over the columns that takes, so twenty under a
   * six-row limit come out 7 + 7 + 6, not 6 + 6 + 6 + 2.
   */
  rows: number
}

/** What a node is, as far as stacking is concerned — see `LayoutResult.stacked`. */
export const STACK_NONE = 0
/** A direct child of a stacked parent: sits in a column, joined by the rail. */
export const STACK_CHILD = 1
/** Deeper inside a column: listed under its parent, joined by a folder spine. */
export const STACK_NESTED = 2

/**
 * The spacing a stack is drawn with, all derived from the chart's own
 * `spacing` so a stack follows a chart that is tighter or looser than the
 * default rather than looking pasted in from another one.
 *
 *  - `gutter`: the strip left of each column the rail runs down.
 *  - `gap`: between two cards in a column — tighter than the gap between
 *    levels, because these are a list, not a hierarchy.
 *  - `indent`: how far a nested node steps in under its parent.
 *  - `bus`: how far below the parent the line turns towards the columns, the
 *    middle of the gap between them, which is where a tiered elbow turns too.
 */
export interface StackGeometry {
  gutter: number
  gap: number
  indent: number
  bus: number
}

export function stackGeometry(spacingX: number, spacingY: number): StackGeometry {
  const sx = spacingX > 0 ? spacingX : 0
  const sy = spacingY > 0 ? spacingY : 0
  return { gutter: sx, gap: sx * 0.75, indent: sx * 1.5, bus: sy / 2 }
}

/**
 * Whether `i` stacks its children by default: more than half of them have
 * nobody under them.
 *
 * Read from the WHOLE tree — not what happens to be open — so the answer does
 * not change when a branch is toggled, and a column never turns back into a
 * row because someone was expanded. A node whose children have not been
 * fetched yet (`unloaded`) counts as having some, since it may.
 *
 * That is what picks out a team and leaves management alone: a director's
 * reports are mostly managers with teams of their own and stay side by side,
 * where a manager's are mostly individual contributors and go into columns.
 */
export function stacksByDefault(tree: Tree, unloaded: Uint8Array | null, i: number): boolean {
  const from = tree.childStart[i]!
  const to = tree.childStart[i + 1]!
  if (to === from) return false
  let leaves = 0
  for (let k = from; k < to; k++) {
    const c = tree.childIndex[k]!
    if (tree.childStart[c + 1]! === tree.childStart[c]! && (unloaded === null || unloaded[c] !== 1)) {
      leaves++
    }
  }
  return leaves * 2 > to - from
}

/**
 * `StackLayout.columns` for a pruned tree: `columns` for every node whose
 * SOURCE node stacks by default, 0 elsewhere. `null` when nothing does, so the
 * layout takes its plain path.
 */
export function stackColumnsFor(
  pruned: Tree,
  toSource: ArrayLike<number>,
  source: Tree,
  unloaded: Uint8Array | null,
  columns: number,
): Uint8Array | null {
  const cols = Math.max(1, Math.min(255, Math.floor(columns)))
  const n = pruned.count
  let out: Uint8Array | null = null
  for (let i = 0; i < n; i++) {
    if (pruned.childStart[i + 1]! === pruned.childStart[i]!) continue
    if (!stacksByDefault(source, unloaded, toSource[i]!)) continue
    out ??= new Uint8Array(n)
    out[i] = cols
  }
  return out
}

/**
 * Whether source node `i` sits inside a stack: true when any ancestor of it
 * stacks by default, since the topmost such ancestor is a stacked parent and
 * everything under it is in its block. `top` stops the walk — an isolated
 * subtree's root, above which nothing is drawn. For the vanilla layer's drop
 * targeting, which has to know that siblings here are above and below each
 * other, not side by side.
 */
export function isInStack(source: Tree, unloaded: Uint8Array | null, i: number, top = -1): boolean {
  if (i === top) return false
  let p = source.parent[i]!
  while (p !== -1) {
    if (stacksByDefault(source, unloaded, p)) return true
    if (p === top) return false
    p = source.parent[p]!
  }
  return false
}

/**
 * Tidy with stacked children. `tidy` is the plain layout, passed in rather than
 * imported so the two modules do not import each other.
 */
export function layoutStacked(
  tree: Tree,
  sizes: Float64Array,
  opts: LayoutOptions,
  tidy: LayoutFn,
): LayoutResult {
  const stack = opts.stack
  const n = tree.count
  if (stack === undefined || stack === null || n === 0) return tidy(tree, sizes, opts)

  const { parent, childStart, childIndex, order } = tree
  const kind = new Uint8Array(n)
  /** The stacked parent a node's block belongs to; -1 outside any block. */
  const headOf = new Int32Array(n).fill(-1)
  const heads: number[] = []

  // Preorder, so a parent's membership is settled before its children ask.
  for (let k = 0; k < n; k++) {
    const i = order[k]!
    const p = parent[i]!
    if (p !== -1) {
      if (kind[p] !== STACK_NONE) {
        kind[i] = STACK_NESTED
        headOf[i] = headOf[p]!
      } else if (headOf[p] === p) {
        kind[i] = STACK_CHILD
        headOf[i] = p
      }
    }
    if (kind[i] === STACK_NONE && (stack.columns[i] ?? 0) > 0 && childStart[i + 1]! > childStart[i]!) {
      // A head marks itself so its children can tell; it is not in a block.
      headOf[i] = i
      heads.push(i)
    }
  }
  if (heads.length === 0) return tidy(tree, sizes, opts)

  const geo = stackGeometry(opts.spacingX, opts.spacingY)
  const rowsLimit = Math.max(1, Math.floor(stack.rows))
  /** Each block member's offset from its block's top-left corner. */
  const offset = new Float64Array(n * 2)
  const blockW = new Float64Array(n)
  const blockH = new Float64Array(n)
  const walk: number[] = []

  for (const h of heads) {
    const from = childStart[h]!
    const m = childStart[h + 1]! - from
    const cols = Math.max(1, Math.min(stack.columns[h]!, Math.ceil(m / rowsLimit)))
    const rows = Math.ceil(m / cols)
    let colX = 0
    let height = 0
    for (let c = 0; c < cols; c++) {
      const first = c * rows
      const last = Math.min(m, first + rows)
      if (first >= last) break
      let y = 0
      let colW = 0
      for (let r = first; r < last; r++) {
        const child = childIndex[from + r]!
        // The child's subtree in preorder, iteratively: a deep chain inside a
        // column must not cost a stack frame per level.
        walk.length = 0
        walk.push(child, 0)
        while (walk.length > 0) {
          const depth = walk.pop()!
          const i = walk.pop()!
          const x = geo.gutter + depth * geo.indent
          offset[i * 2] = colX + x
          offset[i * 2 + 1] = y
          y += sizes[i * 2 + 1]! + geo.gap
          const right = x + sizes[i * 2]!
          if (right > colW) colW = right
          for (let j = childStart[i + 1]! - 1; j >= childStart[i]!; j--) walk.push(childIndex[j]!, depth + 1)
        }
      }
      const colH = y - geo.gap
      if (colH > height) height = colH
      colX += colW + opts.spacingX
    }
    blockW[h] = colX - opts.spacingX
    blockH[h] = height
  }

  // The tree tidy sees: each block folded into ONE extra node, its head's only
  // child, the size of the whole block. A child rather than a bigger head, so
  // tidy's contours see the head's row as just its card and the row below as
  // the block — a closed sibling then sits beside the card, over the empty
  // room the block leaves, instead of outside the block's whole width.
  // Block members keep their index but are left out of `order`, so tidy never
  // visits them; their boxes are written below.
  const total = n + heads.length
  const blockOf = new Int32Array(n).fill(-1)
  for (let j = 0; j < heads.length; j++) blockOf[heads[j]!] = n + j
  const reducedParent = new Int32Array(total)
  reducedParent.set(parent)
  const reducedStart = new Int32Array(total + 1)
  const reducedIndex: number[] = []
  for (let i = 0; i < total; i++) {
    reducedStart[i] = reducedIndex.length
    if (i >= n || kind[i] !== STACK_NONE) continue
    if (headOf[i] === i) {
      reducedIndex.push(blockOf[i]!)
      reducedParent[blockOf[i]!] = i
      continue
    }
    for (let j = childStart[i]!; j < childStart[i + 1]!; j++) reducedIndex.push(childIndex[j]!)
  }
  reducedStart[total] = reducedIndex.length
  const reducedOrder: number[] = []
  for (let k = 0; k < n; k++) {
    const i = order[k]!
    if (kind[i] !== STACK_NONE) continue
    reducedOrder.push(i)
    if (headOf[i] === i) reducedOrder.push(blockOf[i]!)
  }

  const reducedSizes = new Float64Array(total * 2)
  reducedSizes.set(sizes)
  for (const h of heads) {
    reducedSizes[blockOf[h]! * 2] = blockW[h]!
    reducedSizes[blockOf[h]! * 2 + 1] = blockH[h]!
  }

  const reduced: Tree = {
    ...tree,
    count: total,
    parent: reducedParent,
    childStart: reducedStart,
    childIndex: Int32Array.from(reducedIndex),
    order: Int32Array.from(reducedOrder),
  }
  const result = tidy(reduced, reducedSizes, { ...opts, stack: null })
  // Tidy centred each head over its block and put the block one gap below
  // the card, which is where the members go.
  const boxes = result.boxes.slice(0, n * 4)
  for (let i = 0; i < n; i++) {
    if (kind[i] === STACK_NONE) continue
    const b = blockOf[headOf[i]!]! * 4
    const o = i * 4
    boxes[o] = result.boxes[b]! + offset[i * 2]!
    boxes[o + 1] = result.boxes[b + 1]! + offset[i * 2 + 1]!
    boxes[o + 2] = sizes[i * 2]!
    boxes[o + 3] = sizes[i * 2 + 1]!
  }

  // Tidy's bounds already cover every block: each one was a node it measured.
  return { boxes, bounds: result.bounds, stacked: kind }
}
