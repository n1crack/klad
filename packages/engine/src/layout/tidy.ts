import type { Tree } from '../tree.js'
import type { LayoutOptions, LayoutResult } from './types.js'
import { layoutGrouped } from './groups.js'
import { layoutStacked } from './stack.js'

// Re-exported so the 1.0 import path (`from './layout/tidy.js'`) keeps
// resolving these types after they moved to the shared `types.js` the layout
// registry is built on.
export type { LayoutOptions, LayoutResult }

const NONE = -1

/**
 * Non-layered tidy tree layout (van der Ploeg, linear time), adapted to flat
 * typed arrays and driven by tree.order instead of recursion.
 *
 * A virtual super-root is not allocated. Instead a forest is laid out by
 * treating the roots as siblings via the same separation pass.
 *
 * With `opts.stack`, the parents it names draw their children in columns
 * instead of a row — see `stack.ts`. Without it, or when it names nobody,
 * this is the plain algorithm below and nothing else.
 */
export function layout(tree: Tree, sizes: Float64Array, opts: LayoutOptions): LayoutResult {
  if (opts.groups !== undefined && opts.groups !== null) return layoutGrouped(tree, sizes, opts, ungrouped)
  return ungrouped(tree, sizes, opts)
}

/** The layout inside and around every group: stacked or plain tidy. */
function ungrouped(tree: Tree, sizes: Float64Array, opts: LayoutOptions): LayoutResult {
  if (opts.stack !== undefined && opts.stack !== null) return layoutStacked(tree, sizes, opts, tidy)
  return tidy(tree, sizes, opts)
}

function tidy(tree: Tree, sizes: Float64Array, opts: LayoutOptions): LayoutResult {
  const n = tree.count
  const boxes = new Float64Array(n * 4)
  if (n === 0) {
    return { boxes, bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } }
  }

  const { parent, childStart, childIndex, order, roots } = tree
  // The walks go over `order`, not `0..count`: `stack.ts` hands in a tree
  // whose `order` leaves out the nodes it places itself (everyone inside a
  // block), and those must neither be visited nor counted into the bounds.
  // For any other tree the two lengths are the same.
  const visited = order.length

  // Per-node algorithm state.
  const prelim = new Float64Array(n)
  const mod = new Float64Array(n)
  const shift = new Float64Array(n)
  const change = new Float64Array(n)
  const msel = new Float64Array(n) // mod sum of the extreme-left descendant
  const mser = new Float64Array(n) // mod sum of the extreme-right descendant
  const el = new Int32Array(n) // extreme-left descendant
  const er = new Int32Array(n) // extreme-right descendant
  const tl = new Int32Array(n).fill(NONE) // thread, left contour
  const tr = new Int32Array(n).fill(NONE) // thread, right contour

  const y = new Float64Array(n)
  const width = (i: number): number => sizes[i * 2]!
  const height = (i: number): number => sizes[i * 2 + 1]!

  // Absolute y is fixed by the parent chain and never changes, so resolve it up
  // front in preorder. This is what makes the tree "non-layered": a node's depth
  // position depends on its ancestors' heights, not on a uniform row height.
  for (let k = 0; k < visited; k++) {
    const i = order[k]!
    const p = parent[i]!
    y[i] = p === NONE ? 0 : y[p]! + height(p) + opts.spacingY
  }

  const bottom = (i: number): number => y[i]! + height(i)

  // Intervals of low y, as a linked list held in parallel arrays. Reused across
  // every separation pass; `iylTop` points at the head, NONE means empty.
  const iylLowY: number[] = []
  const iylIndex: number[] = []
  const iylNext: number[] = []
  let iylTop = NONE

  const iylReset = (): void => {
    iylLowY.length = 0
    iylIndex.length = 0
    iylNext.length = 0
    iylTop = NONE
  }
  const iylPush = (lowY: number, index: number): void => {
    // Drop entries that this one covers.
    while (iylTop !== NONE && lowY >= iylLowY[iylTop]!) iylTop = iylNext[iylTop]!
    iylLowY.push(lowY)
    iylIndex.push(index)
    iylNext.push(iylTop)
    iylTop = iylLowY.length - 1
  }

  /**
   * Distributes `dist` evenly across the siblings between `si` and `i`, so that
   * a shift caused by one pair does not bunch the nodes in between.
   * `sibs` is the sibling list (CSR slice, or the root list for the forest pass).
   */
  const distributeExtra = (sibs: Int32Array, from: number, i: number, si: number, dist: number): void => {
    if (si === i - 1) return
    const nr = i - si
    shift[sibs[from + si + 1]!]! += dist / nr
    shift[sibs[from + i]!]! -= dist / nr
    change[sibs[from + i]!]! -= dist - dist / nr
  }

  const nextLeftContour = (i: number): number => {
    const from = childStart[i]!
    return childStart[i + 1]! === from ? tl[i]! : childIndex[from]!
  }
  const nextRightContour = (i: number): number => {
    const to = childStart[i + 1]!
    return to === childStart[i]! ? tr[i]! : childIndex[to - 1]!
  }

  /**
   * Pushes sibling `i` far enough right that it clears every sibling to its left.
   * Walks the right contour of the left siblings against the left contour of `i`.
   *
   * Guarantee this actually provides: any two boxes whose vertical extents
   * overlap are separated horizontally by at least `spacingX`. `dist` is
   * computed for the current `(sr, cl)` contour pair regardless of whether
   * those two boxes overlap vertically, so with variable heights and
   * `spacingY > 0` this can over-separate — a box entirely below a left
   * sibling can still be pushed clear of it, even though nothing would have
   * collided. (Ancestor/descendant pairs are the ones affected in practice;
   * an unrelated pair whose vertical extents come within `spacingY` but
   * don't overlap has not been observed to get pushed apart unnecessarily.)
   * The layout is therefore NOT minimum-width in the variable-height case;
   * exact inflation has not been established here, so no figure is given —
   * treat any specific number for it as unverified until re-measured. Do not
   * "fix" this by skipping pairs whose boxes don't overlap vertically — that
   * variant was tried and it introduces real overlaps, because contours
   * advance one node at a time and threads can skip levels, so the
   * conservative (always-compare) approach is load-bearing.
   */
  const separate = (sibs: Int32Array, from: number, i: number): void => {
    let sr = sibs[from + i - 1]!
    let mssr = mod[sr]!
    let cl = sibs[from + i]!
    let mscl = mod[cl]!
    let ih = iylTop
    /**
     * True once this subtree has been pushed right by anything: from then on
     * it is hard against the contour to its left and there is nothing to
     * close up. See `slack` below for the case where it never is.
     */
    let pushed = false
    /**
     * The LEAST slack any contour pair had — `dist` at its largest while
     * still being negative, i.e. the closest the two contours ever come. Only
     * meaningful while nothing has pushed.
     */
    let slack = -Infinity

    while (sr !== NONE && cl !== NONE) {
      while (ih !== NONE && bottom(sr) > iylLowY[ih]!) ih = iylNext[ih]!

      const dist = mssr + prelim[sr]! + width(sr) + opts.spacingX - (mscl + prelim[cl]!)
      if (dist > 0) {
        pushed = true
        mscl += dist
        // Move the subtree and everything it drags with it.
        mod[sibs[from + i]!]! += dist
        msel[sibs[from + i]!]! += dist
        mser[sibs[from + i]!]! += dist
        distributeExtra(sibs, from, i, ih === NONE ? i - 1 : iylIndex[ih]!, dist)
      } else if (!pushed && dist > slack) {
        slack = dist
      }

      const sy = bottom(sr)
      const cy = bottom(cl)
      if (sy <= cy) {
        sr = nextRightContour(sr)
        if (sr !== NONE) mssr += mod[sr]!
      }
      // Written as `!(sy < cy)` rather than the equivalent-looking `sy >= cy`.
      // For finite sy/cy the two are identical, but if a bad `sizes` input
      // (NaN height, out-of-range typed-array read) turns either into NaN,
      // every direct comparison (`<`, `<=`, `>`, `>=`) is false. `sy >= cy`
      // would then be false too, so if `sy <= cy` above also failed to
      // advance `sr` (which it would, since `sy <= cy` is likewise false for
      // NaN), neither pointer would move and this loop would spin forever —
      // a hard hang with no stack, fatal inside a Web Worker. `!(sy < cy)` is
      // true whenever `sy >= cy` is true (same finite behaviour) AND true for
      // NaN, so at least one of the two branches always advances a pointer
      // and the loop is structurally guaranteed to terminate. Do not
      // "simplify" this back to `sy >= cy`.
      if (!(sy < cy)) {
        cl = nextLeftContour(cl)
        if (cl !== NONE) mscl += mod[cl]!
      }
    }

    const self = sibs[from + i]!
    const left = sibs[from]!
    const prev = sibs[from + i - 1]!

    // Nothing pushed this subtree, and every contour pair it was measured
    // against had room to spare: close that gap by pulling it left, by
    // exactly the least of it, so the tightest pair ends up `spacingX` apart.
    //
    // Without this the walk could only ever push, which made the layout
    // asymmetric in a way the owner could see: a node with a wide fan of
    // children sits at their midpoint, and if that midpoint already clears
    // the sibling to its left, nothing brought the two back together. Open a
    // branch and its closed sibling hugged it when the branch was on the
    // LEFT (the sibling gets pushed right, tight against it) and drifted a
    // hundred pixels away when it was on the RIGHT (nothing pushes, so the
    // midpoint stands). Same tree, same two nodes, two different gaps
    // depending on which one you happened to open.
    //
    // Safe by the same measurement that drives the pushes: `sr` follows the
    // merged right contour of ALL the left siblings (that is what the
    // threads are for), so `slack` is the minimum clearance against every
    // one of them, and moving by it keeps the `spacingX` guarantee this
    // function exists to provide. Only this subtree moves — deliberately no
    // `distributeExtra`, which spreads a PUSH across the siblings in
    // between: pulling those left as well would close them onto their own
    // left neighbours, which nothing has measured.
    if (!pushed && slack > -Infinity && slack < 0) {
      mscl += slack
      mod[self]! += slack
      msel[self]! += slack
      mser[self]! += slack
    }

    if (sr === NONE && cl !== NONE) {
      // The left siblings ran out first: thread down to the current contour.
      const li = el[left]!
      tl[li] = cl
      const diff = mscl - mod[cl]! - msel[left]!
      mod[li]! += diff
      prelim[li]! -= diff
      el[left] = el[self]!
      msel[left] = msel[self]!
    } else if (sr !== NONE && cl === NONE) {
      // The current subtree ran out first: thread up to the left contour.
      const ri = er[self]!
      tr[ri] = sr
      const diff = mssr - mod[sr]! - mser[self]!
      mod[ri]! += diff
      prelim[ri]! -= diff
      er[self] = er[prev]!
      mser[self] = mser[prev]!
    }
  }

  /** Applies accumulated shifts to a sibling run. */
  const addChildSpacing = (sibs: Int32Array, from: number, to: number): void => {
    let d = 0
    let modSumDelta = 0
    for (let k = from; k < to; k++) {
      const c = sibs[k]!
      d += shift[c]!
      modSumDelta += d + change[c]!
      mod[c]! += modSumDelta
    }
  }

  /**
   * Positions one node over its already-settled children and records its
   * extreme descendants. `sibs`/`from`/`to` describe that node's child run.
   *
   * Deviation from the paper, and why it's safe: the paper applies
   * `addChildSpacing` during the SECOND walk, after `prelim`/`x` is already
   * fixed. Here, because the whole algorithm is driven by an order array
   * instead of recursion, `addChildSpacing` runs inside `settle()` during the
   * FIRST walk — before `positionRoot`-equivalent code below computes
   * `prelim[i]` from `prelim[first]`/`prelim[last]`. That's a real
   * structural change, not just a reordering of independent steps, so it
   * needs its own justification:
   *
   * For any single `distributeExtra(i, si, dist)` call, the running
   * `modSumDelta` computed in `addChildSpacing` is exactly 0 at every sibling
   * index `<= si` and every index `>= i`: the `+dist/nr` applied at `si + 1`
   * and the `-dist/nr` applied at `i` sum, over the `si+1 .. i-1` span, to
   * `(nr - 1) * dist / nr`, which the `change[c[i]] -= dist - dist/nr` term
   * cancels exactly at index `i`. Since `si >= 0` and `i <= childCount - 1`,
   * the first and last child of the run always net a zero mod delta from any
   * distribution that happened strictly between them, so `prelim[i]` above —
   * which only reads `mod[first]` and `mod[last]` — is unaffected by running
   * `addChildSpacing` early. Empirically: moving `addChildSpacing` back to
   * the paper's second-walk position produces bit-identical output over
   * 3,000 randomized trees, confirming the reordering above is inert. If
   * this move is ever reverted "for fidelity to the paper," or shifted
   * again, this invariant must be re-verified.
   */
  const settle = (i: number, sibs: Int32Array, from: number, to: number): void => {
    if (from === to) {
      el[i] = i
      er[i] = i
      msel[i] = 0
      mser[i] = 0
      return
    }

    // Seeding note: the first entry uses `el` (extreme LEFT descendant of the
    // first sibling) but every subsequent push below uses `er` (extreme
    // RIGHT descendant of the child just settled). This asymmetry is
    // intentional, not a bug, and it is NOT confined to the first separation:
    // across a 4,000-tree corpus the seed entry was still present in the IYL
    // list at the start of a `separate()` call with `i >= 2` in 82,874 cases,
    // and was actually selected as `ih` for a live distribution decision in
    // 2,634 of them. Two independent facts justify leaving it as-is: (a) it
    // matches van der Ploeg's own pseudocode, which seeds with
    // `updateIYL(bottom(t.c[0].el), 0, null)` -- the extreme-left descendant
    // of the first child -- so this is paper-faithful, not an accident; (b)
    // it is empirically immaterial regardless: seeding with `er` instead
    // produced bit-identical output across 4,000 trees and 4 shape families.
    // Separately, the `ih === NONE` fallback in `separate()`
    // (falling back to `i - 1`) never fired anywhere in that corpus either —
    // it is dead code on all tested inputs, but it degrades to "no extra
    // distribution" rather than a bad distribution, so leaving it in place is
    // safe even though it appears unreachable.
    iylReset()
    iylPush(bottom(el[sibs[from]!]!), 0)
    for (let k = from + 1; k < to; k++) {
      const child = sibs[k]!
      const minY = bottom(er[child]!)
      separate(sibs, from, k - from)
      iylPush(minY, k - from)
    }

    addChildSpacing(sibs, from, to)

    const first = sibs[from]!
    const last = sibs[to - 1]!
    prelim[i] = (prelim[first]! + mod[first]! + mod[last]! + prelim[last]! + width(last)) / 2 - width(i) / 2

    el[i] = el[first]!
    msel[i] = msel[first]!
    er[i] = er[last]!
    mser[i] = mser[last]!
  }

  // First walk: children before parents, so iterate preorder backwards.
  for (let k = visited - 1; k >= 0; k--) {
    const i = order[k]!
    settle(i, childIndex, childStart[i]!, childStart[i + 1]!)
  }

  // Forest: separate the roots against each other exactly like siblings.
  if (roots.length > 1) {
    iylReset()
    iylPush(bottom(el[roots[0]!]!), 0)
    for (let k = 1; k < roots.length; k++) {
      const minY = bottom(er[roots[k]!]!)
      separate(roots, 0, k)
      iylPush(minY, k)
    }
    addChildSpacing(roots, 0, roots.length)
  }

  // Second walk: parents before children, so iterate preorder forwards.
  // modSum[i] is the accumulated modifier from the root down to i.
  const modSum = new Float64Array(n)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (let k = 0; k < visited; k++) {
    const i = order[k]!
    const p = parent[i]!
    modSum[i] = (p === NONE ? 0 : modSum[p]!) + mod[i]!
    const x = prelim[i]! + modSum[i]!
    boxes[i * 4] = x
    boxes[i * 4 + 1] = y[i]!
    boxes[i * 4 + 2] = width(i)
    boxes[i * 4 + 3] = height(i)

    if (x < minX) minX = x
    if (y[i]! < minY) minY = y[i]!
    if (x + width(i) > maxX) maxX = x + width(i)
    if (bottom(i) > maxY) maxY = bottom(i)
  }

  // Normalise so the layout starts at the origin.
  if (minX !== 0 || minY !== 0) {
    for (let i = 0; i < n; i++) {
      boxes[i * 4]! -= minX
      boxes[i * 4 + 1]! -= minY
    }
    maxX -= minX
    maxY -= minY
    minX = 0
    minY = 0
  }

  return { boxes, bounds: { minX, minY, maxX, maxY } }
}
