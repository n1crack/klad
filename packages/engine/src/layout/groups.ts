import type { Tree } from '../tree.js'
import type { Orientation } from './orientation.js'
import type { LayoutFn, LayoutOptions, LayoutResult } from './types.js'

/**
 * Group boxes: a node the host names a group — and everyone under it — laid
 * out as one block with a box around it and a title strip along one side.
 *
 * How it fits into the layout without touching tidy: every group's branch is
 * laid out on its own, the padding and title strip are added round it, and in
 * the tree around it the group's head stands in as ONE childless node the
 * size of the whole block. Tidy separates that node from its neighbours like
 * any card, so a block can never overlap anything outside it, and a group
 * inside a group is just a block inside the outer group's own layout. The
 * contents are then moved into the room tidy left. The same idea as
 * `stack.ts`, one level up.
 *
 * Unlike a stacked block, a group's head is INSIDE its block, at the top: the
 * box is the child its parent's connector reaches, and neighbours cannot tuck
 * in beside the head's card. That costs width, and buys a box that is a plain
 * rectangle with nothing else in it.
 */

/** Room between a group's box and the cards in it, on every side but the title's. */
export const GROUP_PAD = 12
/** How deep the title strip is, on top of `GROUP_PAD`. */
export const GROUP_TITLE = 28

/** A side of a box, in the layout's own top-down space. */
export type GroupSide = 'top' | 'right' | 'bottom' | 'left'

/** `LayoutOptions.groups`: where groups start, and which side carries the title. */
export interface GroupLayout {
  /** Per node, in the index space of the tree being laid out: `1` where a group starts. */
  start: Uint8Array
  /**
   * The side the title strip goes on, in the layout's own space — the side
   * that ends up on top on screen once the engine has oriented the chart.
   * See `titleSideFor`.
   */
  titleSide: GroupSide
}

/**
 * Which layout-space side ends up as the top edge on screen. `applyOrientation`
 * flips y for `bt`, and for `lr`/`rl` makes the layout's x the screen's y —
 * which `rtl` then flips.
 */
export function titleSideFor(orientation: Orientation, rtl: boolean): GroupSide {
  if (orientation === 'bt') return 'bottom'
  if (orientation === 'lr' || orientation === 'rl') return rtl ? 'right' : 'left'
  return 'top'
}

/** A group's own colours — see `Options.group`. A field left out is the theme's. */
export interface GroupStyle {
  fill?: string
  stroke?: string
  titleColor?: string
}

/** What starts a group: its title, alone or with the group's own colours. */
export type GroupHead = string | ({ title: string } & GroupStyle)

/** The title a group head carries. */
export const headTitle = (head: GroupHead): string => (typeof head === 'string' ? head : head.title)

/** The colours a group head carries, or `null` for the theme's. */
export const headStyle = (head: GroupHead | null | undefined): GroupStyle | null =>
  head == null || typeof head === 'string' ? null : head

/**
 * The head of the group each node starts, or `null`: a node starts a group
 * when its value's title is non-empty and differs from the title of the group
 * its parent is in. A value is a title, or `{ title, fill?, stroke?,
 * titleColor? }` for a group with its own colours. So a value written on every
 * row starts one group, at the top of the run, and a row with no value stays
 * in the group around it. Titles alone decide: the same title in other
 * colours is still the group around it.
 */
export function groupTitlesFor(tree: Tree, valueOf: (i: number) => unknown): (GroupHead | null)[] {
  const heads: (GroupHead | null)[] = Array.from({ length: tree.count }, () => null)
  const around: (string | null)[] = Array.from({ length: tree.count }, () => null)
  for (let k = 0; k < tree.order.length; k++) {
    const i = tree.order[k]!
    const p = tree.parent[i]!
    const outer = p === -1 ? null : around[p]!
    const value = valueOf(i)
    const title =
      typeof value === 'string'
        ? value
        : typeof value === 'object' &&
            value !== null &&
            typeof (value as { title?: unknown }).title === 'string'
          ? (value as { title: string }).title
          : ''
    if (title !== '' && title !== outer) {
      heads[i] = value as GroupHead
      around[i] = title
    } else {
      around[i] = outer
    }
  }
  return heads
}

/**
 * The layout with groups. `inner` is the layout without them — stacked or
 * plain tidy — passed in so the two modules do not import each other.
 */
export function layoutGrouped(
  tree: Tree,
  sizes: Float64Array,
  opts: LayoutOptions,
  inner: LayoutFn,
): LayoutResult {
  const groups = opts.groups
  const plainOpts: LayoutOptions = { ...opts, groups: null }
  const { parent, childStart, childIndex, order } = tree
  const n = tree.count

  // Heads in preorder, so a group is always listed before the groups in it.
  const heads: number[] = []
  if (groups !== null && groups !== undefined) {
    for (let k = 0; k < order.length; k++) if (groups.start[order[k]!] === 1) heads.push(order[k]!)
  }
  if (heads.length === 0) return inner(tree, sizes, plainOpts)

  const side = groups!.titleSide
  const TITLE = GROUP_PAD + GROUP_TITLE
  const padTop = side === 'top' ? TITLE : GROUP_PAD
  const padRight = side === 'right' ? TITLE : GROUP_PAD
  const padBottom = side === 'bottom' ? TITLE : GROUP_PAD
  const padLeft = side === 'left' ? TITLE : GROUP_PAD

  const isHead = new Uint8Array(n)
  for (const h of heads) isHead[h] = 1
  /** Per node: the head whose block its CARD is drawn in, or -1 outside every group. */
  const owner = new Int32Array(n).fill(-1)
  /** Per nested head: the head whose block its BLOCK sits in. -1 for a top-level head. */
  const blockOwner = new Int32Array(n).fill(-1)
  /** Per node: its card's offset from its owner's block corner. */
  const cardAt = new Float64Array(n * 2)
  /** Per nested head: its block's offset from its block owner's block corner. */
  const blockAt = new Float64Array(n * 2)
  const blockW = new Float64Array(n)
  const blockH = new Float64Array(n)
  /** Per node: what stacking made of it, from whichever layout placed it. */
  let kinds: Uint8Array | null = null
  /** Every node, in the layout call that places it, compact. */
  const compactOf = new Int32Array(n)
  const walk: number[] = []

  // Innermost first: reverse preorder reaches every group before the group
  // around it, so a nested group is already a finished block when its outer
  // group is laid out.
  for (let hk = heads.length - 1; hk >= 0; hk--) {
    const h = heads[hk]!
    // ponytail: one compact tree per group, built from its own branch only —
    // every node is in exactly one layout call, so all of them together cost
    // O(n). Nested groups are leaves here, the size of their block.
    const members: number[] = []
    walk.length = 0
    walk.push(h)
    while (walk.length > 0) {
      const i = walk.pop()!
      compactOf[i] = members.length
      members.push(i)
      if (i !== h && isHead[i] === 1) continue
      for (let j = childStart[i + 1]! - 1; j >= childStart[i]!; j--) walk.push(childIndex[j]!)
    }
    const m = members.length
    const cParent = new Int32Array(m)
    const cStart = new Int32Array(m + 1)
    const cIndex: number[] = []
    const cSizes = new Float64Array(m * 2)
    const cColumns = opts.stack === null || opts.stack === undefined ? null : new Uint8Array(m)
    for (let c = 0; c < m; c++) {
      const i = members[c]!
      cParent[c] = c === 0 ? -1 : compactOf[parent[i]!]!
      cStart[c] = cIndex.length
      const leaf = c !== 0 && isHead[i] === 1
      if (!leaf)
        for (let j = childStart[i]!; j < childStart[i + 1]!; j++) cIndex.push(compactOf[childIndex[j]!]!)
      cSizes[c * 2] = leaf ? blockW[i]! : sizes[i * 2]!
      cSizes[c * 2 + 1] = leaf ? blockH[i]! : sizes[i * 2 + 1]!
      if (cColumns !== null) cColumns[c] = opts.stack!.columns[i] ?? 0
    }
    cStart[m] = cIndex.length
    const compact: Tree = {
      count: m,
      indexToId: [],
      idToIndex: new Map(),
      parent: cParent,
      childStart: cStart,
      childIndex: Int32Array.from(cIndex),
      roots: Int32Array.of(0),
      depth: new Int32Array(m),
      // Members were numbered in preorder, so the identity is the walk order.
      order: Int32Array.from({ length: m }, (_, c) => c),
      warnings: [],
    }
    const laid = inner(compact, cSizes, {
      ...plainOpts,
      stack: cColumns === null ? opts.stack : { columns: cColumns, rows: opts.stack!.rows },
    })
    blockW[h] = laid.bounds.maxX - laid.bounds.minX + padLeft + padRight
    blockH[h] = laid.bounds.maxY - laid.bounds.minY + padTop + padBottom
    for (let c = 0; c < m; c++) {
      const i = members[c]!
      const x = padLeft + laid.boxes[c * 4]! - laid.bounds.minX
      const y = padTop + laid.boxes[c * 4 + 1]! - laid.bounds.minY
      if (c !== 0 && isHead[i] === 1) {
        blockOwner[i] = h
        blockAt[i * 2] = x
        blockAt[i * 2 + 1] = y
      } else {
        owner[i] = h
        cardAt[i * 2] = x
        cardAt[i * 2 + 1] = y
      }
      // The head's own kind is decided by the layout its BLOCK sits in.
      if (c !== 0 && laid.stacked !== undefined) {
        kinds ??= new Uint8Array(n)
        kinds[i] = laid.stacked[c]!
      }
    }
  }

  // The tree around every top-level group: each head a childless node the
  // size of its block, everything inside left out of `order`.
  const outerStart = new Int32Array(n + 1)
  const outerIndex: number[] = []
  for (let i = 0; i < n; i++) {
    outerStart[i] = outerIndex.length
    if (isHead[i] === 1) continue
    for (let j = childStart[i]!; j < childStart[i + 1]!; j++) outerIndex.push(childIndex[j]!)
  }
  outerStart[n] = outerIndex.length
  const outerOrder: number[] = []
  for (let k = 0; k < order.length; k++) {
    const i = order[k]!
    if (owner[i] === -1 || (isHead[i] === 1 && blockOwner[i] === -1)) outerOrder.push(i)
  }
  const outerSizes = sizes.slice()
  for (const h of heads) {
    if (blockOwner[h] !== -1) continue
    outerSizes[h * 2] = blockW[h]!
    outerSizes[h * 2 + 1] = blockH[h]!
  }
  const outer = inner(
    {
      ...tree,
      childStart: outerStart,
      childIndex: Int32Array.from(outerIndex),
      order: Int32Array.from(outerOrder),
    },
    outerSizes,
    plainOpts,
  )

  // Outside in: a block's corner is known before the blocks and cards in it.
  const boxes = outer.boxes.slice(0, n * 4)
  const rects = new Float64Array(n * 4)
  for (const h of heads) {
    const o = h * 4
    const b = blockOwner[h]!
    if (b === -1) {
      rects[o] = outer.boxes[o]!
      rects[o + 1] = outer.boxes[o + 1]!
    } else {
      rects[o] = rects[b * 4]! + blockAt[h * 2]!
      rects[o + 1] = rects[b * 4 + 1]! + blockAt[h * 2 + 1]!
    }
    rects[o + 2] = blockW[h]!
    rects[o + 3] = blockH[h]!
  }
  for (let i = 0; i < n; i++) {
    const h = owner[i]!
    if (h === -1) continue
    const o = i * 4
    boxes[o] = rects[h * 4]! + cardAt[i * 2]!
    boxes[o + 1] = rects[h * 4 + 1]! + cardAt[i * 2 + 1]!
    boxes[o + 2] = sizes[i * 2]!
    boxes[o + 3] = sizes[i * 2 + 1]!
  }

  if (outer.stacked !== undefined) {
    kinds ??= new Uint8Array(n)
    for (let i = 0; i < n; i++)
      if (owner[i] === -1 || (isHead[i] === 1 && blockOwner[i] === -1)) kinds[i] = outer.stacked[i]!
  }

  // The outer layout measured every top-level block as a node, so its bounds
  // already hold every group.
  return kinds === null
    ? { boxes, bounds: outer.bounds, groups: rects }
    : { boxes, bounds: outer.bounds, groups: rects, stacked: kinds }
}
