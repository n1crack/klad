import type { Tree } from './tree.js'

export interface VisibleTree {
  /**
   * A fully valid Tree containing only visible nodes. It is derived, not
   * parsed, so its `warnings` is always `[]` — every `duplicate-id`,
   * `orphan-parent`, and `cycle` diagnostic lives on the source `Tree` passed
   * into `pruneToVisible`, not on `visibleTree.tree`. Read diagnostics from
   * the source tree.
   */
  tree: Tree
  /** Visible index -> original index. */
  toSource: Int32Array
  /** Original index -> visible index, or -1 when hidden. */
  fromSource: Int32Array
}

/**
 * Prunes `tree` to the nodes reachable without passing through a closed parent.
 * `open[i] === 1` means node `i` reveals its children; a closed node is still
 * visible itself.
 *
 * `isolateRoot` re-roots the result at one node: that node and its open
 * descendants, and nothing else — not its siblings, not its ancestors, not the
 * other roots. Everything downstream then treats it AS the tree, which is what
 * makes "show me only this branch" a pruning question rather than a special
 * case threaded through layout, bounds, hit-testing and export. `-1` (the
 * default) prunes the whole forest as before.
 *
 * `hide` removes nodes outright: 1 for a node that goes, whatever else says.
 * Separate from `keep` because the two mean opposite things and compose
 * differently — `keep` is "only these, and they override collapse", `hide` is
 * "not these". It exists for a capped level, where the tree still CONTAINS the
 * children that did not fit (so search finds them, `stats` counts them and the
 * nested-set bounds stay meaningful) and only the drawn tree is smaller.
 *
 * `keep` filters: 1 for a node that stays, 0 for one that goes. It is the
 * COMPLETE answer — a node in the mask is kept whether or not its parent is
 * open, because the mask is only ever built by a caller who has already
 * decided what should be on screen, and a filter whose results stayed hidden
 * behind a collapsed ancestor would be answering a different question than
 * the one anyone asked. Its parent still has to be in the mask, which is what
 * makes "the ancestors that lead to a match" the caller's job rather than a
 * second rule here. `null` (the default) filters nothing.
 *
 * Walks the source tree in preorder, which guarantees a parent is decided before
 * its children — no recursion, so a 50k-deep chain is fine. Visible indices are
 * assigned in that same preorder, so the returned tree's `order` is simply
 * `0..count-1`.
 */
export function pruneToVisible(
  tree: Tree,
  open: Uint8Array,
  isolateRoot = -1,
  keep: Uint8Array | null = null,
  hide: Uint8Array | null = null,
): VisibleTree {
  const n = tree.count
  const fromSource = new Int32Array(n).fill(-1)
  const kept: number[] = []

  for (let k = 0; k < n; k++) {
    const src = tree.order[k]!
    if (hide !== null && hide[src] === 1) continue
    if (keep !== null && keep[src] !== 1) continue
    // The isolate root is kept whatever its own parent says — it is a root
    // now. Its descendants need no special handling at all: preorder means
    // their ancestors were decided first, so the ordinary rule below keeps
    // exactly the open ones and drops everything outside the subtree, whose
    // parents were never kept.
    if (src !== isolateRoot) {
      const p = tree.parent[src]!
      // While isolating, a genuine root that is not THE root is out — it has
      // no parent to have been excluded by.
      if (isolateRoot !== -1 && p === -1) continue
      if (p !== -1) {
        // Hidden if the parent is hidden — and, unless a filter is deciding,
        // if it is visible but closed. A filter overrides collapse on
        // purpose: its mask already says what should be on screen, and
        // results left hidden behind a closed ancestor would answer a
        // question nobody asked.
        if (fromSource[p] === -1) continue
        if (keep === null && open[p] !== 1) continue
      }
    }
    fromSource[src] = kept.length
    kept.push(src)
  }

  const count = kept.length
  const toSource = Int32Array.from(kept)
  const parent = new Int32Array(count)
  const indexToId: string[] = Array.from({ length: count })
  const idToIndex = new Map<string, number>()
  const depth = new Int32Array(count)
  const order = new Int32Array(count)

  const childCount = new Int32Array(count)
  const rootList: number[] = []

  for (let i = 0; i < count; i++) {
    const src = toSource[i]!
    const srcParent = tree.parent[src]!
    const p = srcParent === -1 ? -1 : fromSource[srcParent]!
    parent[i] = p
    if (p === -1) rootList.push(i)
    else childCount[p]!++
    indexToId[i] = tree.indexToId[src]!
    idToIndex.set(indexToId[i]!, i)
    depth[i] = p === -1 ? 0 : depth[p]! + 1
    order[i] = i
  }

  const childStart = new Int32Array(count + 1)
  for (let i = 0; i < count; i++) childStart[i + 1] = childStart[i]! + childCount[i]!
  const cursor = Int32Array.from(childStart.subarray(0, count))
  const childIndex = new Int32Array(count - rootList.length)
  for (let i = 0; i < count; i++) {
    const p = parent[i]!
    if (p !== -1) childIndex[cursor[p]!++] = i
  }

  const tree2: Tree = {
    count,
    indexToId,
    idToIndex,
    parent,
    childStart,
    childIndex,
    roots: Int32Array.from(rootList),
    depth,
    order,
    warnings: [],
  }

  return { tree: tree2, toSource, fromSource }
}

/**
 * Turns extra links between SOURCE nodes into pairs of VISIBLE indices, for
 * drawing — see `Options.links` in core.
 *
 * `links` is `[from0, to0, from1, to1, ...]` in source indices. An end that is
 * not visible — inside a collapsed branch, behind a cap, outside a filter —
 * moves up to its nearest visible ancestor, so the relationship still points
 * at the branch that holds the node rather than vanishing. A link whose two
 * ends land on the same node says nothing and is dropped; so is one with an
 * end that has no visible ancestor at all, which is what an isolated branch
 * makes of everything outside it.
 *
 * `kept`, when given, receives the position in `links` (pair number, not
 * array offset) of every link that survives, in output order — what lets a
 * caller carry each link's own label and arrows across. `folded` receives,
 * per surviving link, which of its ends had to move to an ancestor: `1` the
 * `to` end, `2` the `from` end.
 */
export function resolveLinks(
  links: Int32Array,
  sourceParent: Int32Array,
  fromSource: Int32Array,
  kept?: number[],
  folded?: number[],
): Int32Array {
  const visibleOf = (source: number): number => {
    let at = source
    while (at !== -1) {
      const shown = fromSource[at] ?? -1
      if (shown !== -1) return shown
      at = sourceParent[at] ?? -1
    }
    return -1
  }
  const out: number[] = []
  for (let i = 0; i + 1 < links.length; i += 2) {
    const a = visibleOf(links[i]!)
    const b = visibleOf(links[i + 1]!)
    if (a === -1 || b === -1 || a === b) continue
    out.push(a, b)
    kept?.push(i / 2)
    // Which ends were moved up to an ancestor: 1 the `to` end, 2 the `from`
    // end — the same bits as an arrow's, so a renderer can mask one with the
    // other.
    folded?.push((b === fromSource[links[i + 1]!] ? 0 : 1) | (a === fromSource[links[i]!] ? 0 : 2))
  }
  return Int32Array.from(out)
}

/**
 * Per-link decoration for `setLinks`, indexed by pair number: arrowhead flags
 * (`LINK_ARROW_END` / `LINK_ARROW_START`) and the text on the link's middle.
 * Either may be `null` when no link has one.
 */
export interface LinkStyle {
  arrows: Uint8Array | null
  labels: readonly (string | null)[] | null
  /** Each link's own colour, or `null` for the theme's `linkStroke`. */
  colors?: readonly (string | null)[] | null
}

/** `links` resolved against what is on screen, with each kept link's style
 * carried across — see `resolveLinkSet`. Arrays are per output link. */
export interface ResolvedLinks {
  pairs: Int32Array
  arrows: Uint8Array | null
  labels: (string | null)[] | null
  colors: (string | null)[] | null
  /** Which ends stand in for a hidden node — see `resolveLinks`' `folded`. */
  folded: Uint8Array | null
}

/**
 * `resolveLinks`, plus each link's style, plus one more step: links that only
 * meet because the chart is folded are drawn as one.
 *
 * Close a few branches and several links can land on the same two visible
 * nodes — three people in one department each linked to someone in another
 * all become "this department to that one". Drawn separately they are three
 * copies of one line, on top of each other, with their labels stacked on the
 * same spot. So links with at least one folded end that land on the same
 * pair (either way round) become a single link: its label is each member's
 * label once, with a count where several share it (`Mentor ×2 · On loan`),
 * or just the count (`×3`) when none has one; its
 * colour the shared colour or the theme's, its folded ends ringed, and no
 * arrowheads, since the members need not agree on a direction. Open a
 * branch and they come apart again. Links whose two ends are both on screen
 * are never merged: those were drawn between those two nodes on purpose.
 */
export function resolveLinkSet(
  links: Int32Array,
  style: LinkStyle | null,
  sourceParent: Int32Array,
  fromSource: Int32Array,
): ResolvedLinks {
  const kept: number[] = []
  const foldedAll: number[] = []
  const resolved = resolveLinks(links, sourceParent, fromSource, kept, foldedAll)
  const groups = new Map<string, number[]>()
  const order: Array<number | number[]> = []
  for (let i = 0; i < kept.length; i++) {
    if (foldedAll[i] === 0) {
      order.push(i)
      continue
    }
    const a = resolved[i * 2]!
    const b = resolved[i * 2 + 1]!
    const key = a < b ? `${a},${b}` : `${b},${a}`
    const group = groups.get(key)
    if (group === undefined) {
      const fresh = [i]
      groups.set(key, fresh)
      order.push(fresh)
    } else group.push(i)
  }

  const pairs: number[] = []
  const arrows: number[] = []
  const labels: (string | null)[] = []
  const colors: (string | null)[] = []
  const folded: number[] = []
  const styleOf = <T>(list: readonly (T | null)[] | null | undefined, i: number): T | null =>
    list == null ? null : (list[kept[i]!] ?? null)
  for (const entry of order) {
    const members = typeof entry === 'number' ? [entry] : entry
    const first = members[0]!
    const a = resolved[first * 2]!
    const b = resolved[first * 2 + 1]!
    pairs.push(a, b)
    if (members.length === 1) {
      arrows.push(style?.arrows?.[kept[first]!] ?? 0)
      labels.push(styleOf(style?.labels, first))
      colors.push(styleOf(style?.colors, first))
      folded.push(foldedAll[first]!)
      continue
    }
    // Folded ends, turned to the merged link's own direction and pooled.
    let fold = 0
    for (const m of members) {
      const f = foldedAll[m]!
      const same = resolved[m * 2] === a
      fold |= same ? f : ((f & 1) << 1) | ((f & 2) >> 1)
    }
    folded.push(fold)
    arrows.push(0)
    // Each label once, with how many carry it: `Mentor ×2 · On loan`.
    const counts = new Map<string, number>()
    for (const m of members) {
      const l = styleOf(style?.labels, m)
      if (l != null && l !== '') counts.set(l, (counts.get(l) ?? 0) + 1)
    }
    labels.push(
      counts.size === 0
        ? `×${members.length}`
        : [...counts].map(([l, c]) => (c > 1 ? `${l} ×${c}` : l)).join(' · '),
    )
    const memberColors = members.map((m) => styleOf(style?.colors, m))
    colors.push(memberColors.every((c) => c === memberColors[0]) ? memberColors[0]! : null)
  }
  return {
    pairs: Int32Array.from(pairs),
    arrows: arrows.some((f) => f !== 0) ? Uint8Array.from(arrows) : null,
    labels: labels.some((l) => l !== null) ? labels : null,
    colors: colors.some((c) => c !== null) ? colors : null,
    folded: folded.some((f) => f !== 0) ? Uint8Array.from(folded) : null,
  }
}
