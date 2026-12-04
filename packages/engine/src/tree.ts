import type { NodeData, Warning } from './types.js'

export interface Tree {
  /** Number of unique nodes. */
  count: number
  /** Dense index -> user id. */
  indexToId: string[]
  /** User id -> dense index. */
  idToIndex: Map<string, number>
  /** Parent index per node, -1 for roots. */
  parent: Int32Array
  /** CSR offsets, length count + 1. Children of i are childIndex[childStart[i] .. childStart[i+1]). */
  childStart: Int32Array
  /** CSR payload, length count - roots.length (every non-root appears exactly once). */
  childIndex: Int32Array
  /** Root indices, in input order. */
  roots: Int32Array
  /** Depth per node, roots are 0. */
  depth: Int32Array
  /** Preorder traversal: parents always precede their children. */
  order: Int32Array
  warnings: Warning[]
}

/**
 * Builds the flat index structures every other core module reads.
 * Never recurses: a 50k-deep chain is a supported input.
 */
export function normalize(data: readonly NodeData[]): Tree {
  const warnings: Warning[] = []

  // Pass 1: assign dense indices, last duplicate wins.
  const idToIndex = new Map<string, number>()
  const indexToId: string[] = []
  const rawParentId: (string | null)[] = []
  const duplicates = new Set<string>()

  for (const node of data) {
    const existing = idToIndex.get(node.id)
    const parentId = node.parentId ?? null
    if (existing === undefined) {
      idToIndex.set(node.id, indexToId.length)
      indexToId.push(node.id)
      rawParentId.push(parentId)
    } else {
      duplicates.add(node.id)
      rawParentId[existing] = parentId
    }
  }

  for (const id of duplicates) {
    warnings.push({ code: 'duplicate-id', detail: `id "${id}" appears more than once`, ids: [id] })
  }

  const count = indexToId.length
  const parent = new Int32Array(count).fill(-1)

  // Pass 2: resolve parents. Unresolvable parents become roots.
  for (let i = 0; i < count; i++) {
    const pid = rawParentId[i]
    if (pid === null || pid === undefined) continue
    const p = idToIndex.get(pid)
    if (p === undefined) {
      warnings.push({
        code: 'orphan-parent',
        detail: `parent "${pid}" not found`,
        ids: [indexToId[i]!],
      })
      continue
    }
    parent[i] = p
  }

  // Pass 3: break cycles. Colour marking, iterative, no recursion.
  // 0 = unvisited, 1 = on the current path, 2 = settled.
  // Non-null assertions below (`parent[node]!` etc.) are safe throughout this
  // function: every index used is either a loop counter bounded by `count`
  // or a value read from `parent`, which is only ever populated with -1 or
  // another in-range index (see pass 2). That invariant does NOT hold for
  // the exported `subtreeOf`/`wouldCreateCycle` below, whose indices are
  // supplied by external callers — see the bounds checks there instead of `!`.
  const colour = new Uint8Array(count)
  const path: number[] = []
  for (let start = 0; start < count; start++) {
    if (colour[start] !== 0) continue
    path.length = 0
    let node = start
    while (node !== -1 && colour[node] === 0) {
      colour[node] = 1
      path.push(node)
      node = parent[node]!
    }
    if (node !== -1 && colour[node] === 1) {
      // Found a back-edge into the current path. Root the node it points at.
      const cycleStart = path.indexOf(node)
      const cycle = path.slice(cycleStart)
      warnings.push({
        code: 'cycle',
        detail: `cycle detected: ${cycle.map((i) => indexToId[i]).join(' -> ')}`,
        ids: cycle.map((i) => indexToId[i]!),
      })
      parent[node] = -1
    }
    for (const n of path) colour[n] = 2
  }

  // Pass 4: CSR children, preserving input order among siblings.
  const childStart = new Int32Array(count + 1)
  for (let i = 0; i < count; i++) {
    const p = parent[i]!
    if (p !== -1) childStart[p + 1]!++
  }
  for (let i = 0; i < count; i++) childStart[i + 1]! += childStart[i]!
  const cursor = Int32Array.from(childStart.subarray(0, count))
  let rootCount = 0
  for (let i = 0; i < count; i++) if (parent[i] === -1) rootCount++
  // Length count - rootCount, matching pruneToVisible's Tree producer and the
  // Tree doc comment: every non-root appears exactly once, roots never do.
  const childIndex = new Int32Array(count - rootCount)
  const rootList: number[] = []
  for (let i = 0; i < count; i++) {
    const p = parent[i]!
    if (p === -1) rootList.push(i)
    else childIndex[cursor[p]!++] = i
  }
  const roots = Int32Array.from(rootList)

  // Pass 5: preorder and depth, using an explicit stack.
  const order = new Int32Array(count)
  const depth = new Int32Array(count)
  let cursorOut = 0
  const stack: number[] = []
  for (let i = roots.length - 1; i >= 0; i--) stack.push(roots[i]!)
  while (stack.length > 0) {
    const node = stack.pop()!
    order[cursorOut++] = node
    const p = parent[node]!
    depth[node] = p === -1 ? 0 : depth[p]! + 1
    const from = childStart[node]!
    const to = childStart[node + 1]!
    for (let c = to - 1; c >= from; c--) stack.push(childIndex[c]!)
  }

  return { count, indexToId, idToIndex, parent, childStart, childIndex, roots, depth, order, warnings }
}

/**
 * Returns the node plus every descendant, in preorder.
 * Returns an empty array for an out-of-range index — unlike `normalize()`,
 * indices here come from the caller and are not guaranteed to be in range,
 * so they must be validated before any `!` indexed access is safe.
 */
export function subtreeOf(tree: Tree, index: number): Int32Array {
  if (index < 0 || index >= tree.count) return new Int32Array(0)
  const out: number[] = []
  const stack = [index]
  while (stack.length > 0) {
    const node = stack.pop()!
    out.push(node)
    const from = tree.childStart[node]!
    const to = tree.childStart[node + 1]!
    for (let c = to - 1; c >= from; c--) stack.push(tree.childIndex[c]!)
  }
  return Int32Array.from(out)
}

/**
 * True when making `newParent` the parent of `index` would form a cycle.
 * Both indices are caller-supplied (e.g. computed by drag-drop reparenting)
 * and are not guaranteed to be in range, so they are validated up front —
 * an out-of-range `parent[]` read returns `undefined`, not `-1`, and
 * `undefined !== -1` would otherwise loop forever climbing the parent chain.
 * An invalid index/newParent cannot create a cycle, so this returns `false`;
 * callers are responsible for rejecting invalid indices on their own terms.
 */
export function wouldCreateCycle(tree: Tree, index: number, newParent: number): boolean {
  if (index < 0 || index >= tree.count) return false
  if (newParent < 0 || newParent >= tree.count) return false
  let node: number = newParent
  while (node !== -1) {
    if (node === index) return true
    node = tree.parent[node]!
  }
  return false
}

/**
 * Per-node subtree sizes, all three of them, in one O(count) pass.
 *
 * Computed once against a `Tree` and then read as plain array lookups. That
 * split is the whole point: a card that wants to show "12 direct / 340 total"
 * needs the number while it is being drawn, and walking a subtree at that
 * moment would be O(subtree) per node per frame — precisely the shape of work
 * the 50k-node budget rules out. Recomputing is only ever needed when the tree
 * itself changes, which is when `normalize` runs anyway.
 *
 * Never recurses: a 50k-deep chain is a supported input, so the accumulation
 * walks `tree.order` (preorder — parents always precede their children)
 * backwards, which visits every node only after all of its own children. That
 * is the same guarantee a post-order recursion gives, without the stack.
 */
export interface SubtreeStats {
  /** Number of direct children per node. */
  directChildren: Int32Array
  /** Number of nodes strictly below each node — its whole subtree minus
   * itself. A leaf is 0. */
  descendants: Int32Array
  /** How many levels the node's own subtree extends below it: 0 for a leaf,
   * 1 for a node whose children are all leaves. Deliberately NOT the node's
   * distance from the root, which is `tree.depth` and answers a different
   * question. */
  height: Int32Array
  /**
   * Nested-set bounds — the classic interleaved numbering, 1-based, where a
   * node's own pair brackets every pair below it:
   *
   * ```
   *  1 root                                        16
   *    2 a        7     8 b                  15
   *      3 a1  4   5 a2  6    9 b1 10   11 b2   14
   *                                        12 b2a 13
   * ```
   *
   * What they are FOR is the comparison they turn into. "Is this node inside
   * that branch" is otherwise a walk up the parent chain of unbounded length;
   * here it is `lft > a.lft && rgt < a.rgt`, two reads and two compares,
   * which is what makes filtering a large tree by branch cheap enough to do
   * per frame. `rgt - lft` is also `2 * descendants + 1`, so the subtree size
   * is in the pair too.
   *
   * The interleaved form rather than a half-open preorder range because this
   * is also the encoding a database storing a hierarchy as nested sets uses —
   * `lft`/`rgt` columns, `WHERE lft BETWEEN … AND …` — and the point of
   * exposing them is that they can go straight back.
   *
   * Numbered across the whole FOREST, not per root: two roots' ranges are
   * disjoint, so the comparison stays correct for a node in either of them.
   */
  lft: Int32Array
  rgt: Int32Array
  /**
   * Childless nodes at or below this one. A leaf's own count is 1.
   *
   * A different question from `descendants`, which counts everything below —
   * "how many files are in this folder, at any depth" against "how many rows
   * does this branch occupy". Filled by the same reverse sweep that totals the
   * descendants, so it costs nothing extra.
   */
  leaves: Int32Array
}

export function computeSubtreeStats(tree: Tree): SubtreeStats {
  const n = tree.count
  const directChildren = new Int32Array(n)
  const descendants = new Int32Array(n)
  const height = new Int32Array(n)
  const lft = new Int32Array(n)
  const rgt = new Int32Array(n)
  const leaves = new Int32Array(n)

  for (let i = 0; i < n; i++) {
    directChildren[i] = tree.childStart[i + 1]! - tree.childStart[i]!
    // A leaf counts itself. Anything with children starts at zero and is
    // totalled from below by the sweep after this.
    if (directChildren[i] === 0) leaves[i] = 1
  }

  // Reverse preorder: every node is visited after all of its descendants, so
  // a child's totals are final by the time its parent reads them. Roots
  // (`parent === -1`) simply have nobody to contribute to.
  for (let k = n - 1; k >= 0; k--) {
    const i = tree.order[k]!
    const p = tree.parent[i]!
    if (p === -1) continue
    descendants[p]! += descendants[i]! + 1
    leaves[p]! += leaves[i]!
    const viaChild = height[i]! + 1
    if (viaChild > height[p]!) height[p] = viaChild
  }

  // Nested-set bounds, forward this time. A node's `rgt` is fully determined
  // by its `lft` and its (now final) descendant count, so no second traversal
  // is needed to close a node — which is what lets this be a flat sweep
  // rather than the enter/exit recursion the numbering is usually described
  // with, and is why a 50k-deep chain is fine here too.
  //
  // `next` holds the next free number INSIDE a node, which its children take
  // in turn. Preorder guarantees a parent is numbered before any of its
  // children read it, and that siblings arrive in order.
  const next = new Int32Array(n)
  let forest = 1
  for (let k = 0; k < n; k++) {
    const i = tree.order[k]!
    const p = tree.parent[i]!
    const start = p === -1 ? forest : next[p]!
    lft[i] = start
    rgt[i] = start + descendants[i]! * 2 + 1
    if (p === -1) forest = rgt[i]! + 1
    else next[p] = rgt[i]! + 1
    next[i] = start + 1
  }

  return { directChildren, descendants, height, lft, rgt, leaves }
}

/**
 * The branch structure the branch-coloured layouts paint from (see
 * `render/palette.ts`), in one place for the engine and for core's export,
 * which computes it on the main thread where the worker's copy is out of
 * reach.
 *
 * - `branchOf`: each node's TOP-LEVEL ancestor — a child of a root, which is
 *   its own — or -1 for a root.
 * - `branchDepth`: how far below that ancestor it sits; 0 for the ancestor.
 * - `branchShift`: where in its branch's hue range a node sits, for
 *   `Theme.paletteDrift` to spread the branch's hue across. The children of a
 *   top-level ancestor are spread from -1 (first) to 1 (last); each level
 *   below spreads ITS children around their parent's value by half the span
 *   the level above used, so a sub-folder's own contents are told apart too
 *   while staying near its hue. An only child takes its parent's value; roots
 *   and the ancestors themselves are 0. Bounded by ±2 however deep.
 *
 * Two preorder passes; `order` puts every parent before its children, so
 * each lookup is already filled in.
 */
export function branchStructure(tree: Tree): {
  branchOf: Int32Array
  branchDepth: Int32Array
  branchShift: Float32Array
} {
  const n = tree.count
  const { parent, order, childStart, childIndex } = tree
  const of = new Int32Array(n)
  const bd = new Int32Array(n)
  for (let k = 0; k < n; k++) {
    const i = order[k]!
    const p = parent[i]!
    if (p === -1) {
      of[i] = -1
      bd[i] = 0
    } else if (of[p] === -1) {
      of[i] = i // a child of a root: this node IS a branch
      bd[i] = 0
    } else {
      of[i] = of[p]!
      bd[i] = bd[p]! + 1
    }
  }
  const shift = new Float32Array(n)
  for (let k = 0; k < n; k++) {
    const p = order[k]!
    // Only nodes at or below a top-level ancestor hand out shifts; a root's
    // children are the ancestors, and they stay on the palette's own hue.
    if (of[p] === -1) continue
    const from = childStart[p]!
    const count = childStart[p + 1]! - from
    // ±1 for the ancestor's children, ±0.5 a level down, and so on.
    const span = 1 / 2 ** bd[p]!
    for (let j = 0; j < count; j++) {
      const local = count === 1 ? 0 : (j / (count - 1)) * 2 - 1
      shift[childIndex[from + j]!] = shift[p]! + local * span
    }
  }
  return { branchOf: of, branchDepth: bd, branchShift: shift }
}
