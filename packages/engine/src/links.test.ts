import { describe, expect, it } from 'vitest'
import { normalize } from './tree.js'
import { pruneToVisible, resolveLinks, resolveLinkSet } from './visible.js'
import {
  LINK_LINE,
  LINK_MOVE,
  LINK_QUAD,
  linkMarks,
  linkPath,
  linkPaths,
  linkLabelPoint,
} from './render/edge-geometry.js'
import { toSVG } from './render/svg.js'

// a ─┬─ b ── c
//    └─ d ── e
const DATA = [
  { id: 'a' },
  { id: 'b', parentId: 'a' },
  { id: 'c', parentId: 'b' },
  { id: 'd', parentId: 'a' },
  { id: 'e', parentId: 'd' },
]

const tree = normalize(DATA)
const at = (id: string): number => tree.idToIndex.get(id)!
const pairs = (...ids: string[]): Int32Array => Int32Array.from(ids.map(at))

describe('resolveLinks', () => {
  it('maps both ends to visible indices when both are on screen', () => {
    const v = pruneToVisible(tree, new Uint8Array(tree.count).fill(1))
    const out = resolveLinks(pairs('c', 'e'), tree.parent, v.fromSource)
    expect(Array.from(out).map((i) => v.tree.indexToId[i])).toEqual(['c', 'e'])
  })

  it('moves an end inside a collapsed branch up to the branch', () => {
    const open = new Uint8Array(tree.count).fill(1)
    open[at('d')] = 0
    const v = pruneToVisible(tree, open)
    const out = resolveLinks(pairs('c', 'e'), tree.parent, v.fromSource)
    expect(Array.from(out).map((i) => v.tree.indexToId[i])).toEqual(['c', 'd'])
  })

  it('drops a link whose ends land on the same node', () => {
    const open = new Uint8Array(tree.count).fill(1)
    open[at('a')] = 0
    const v = pruneToVisible(tree, open)
    expect(resolveLinks(pairs('c', 'e'), tree.parent, v.fromSource).length).toBe(0)
  })

  it('reports which links survived, so their labels and arrows can follow', () => {
    const open = new Uint8Array(tree.count).fill(1)
    open[at('a')] = 0
    const v = pruneToVisible(tree, open)
    const kept: number[] = []
    // With `a` closed, both links fold into `a` and neither survives.
    resolveLinks(pairs('c', 'e', 'b', 'a'), tree.parent, v.fromSource, kept)
    expect(kept).toEqual([])
    const all = pruneToVisible(tree, new Uint8Array(tree.count).fill(1))
    // Everything open: the first link is a node to itself, the second is kept.
    resolveLinks(pairs('c', 'c', 'c', 'e'), tree.parent, all.fromSource, kept)
    expect(kept).toEqual([1])
  })

  it('says which ends were moved to an ancestor', () => {
    const open = new Uint8Array(tree.count).fill(1)
    open[at('d')] = 0
    const v = pruneToVisible(tree, open)
    const folded: number[] = []
    // c -> e: `e` is inside closed `d`, so the `to` end moved (1). e -> c: the `from` end (2).
    resolveLinks(pairs('c', 'e', 'e', 'c'), tree.parent, v.fromSource, [], folded)
    expect(folded).toEqual([1, 2])
  })

  it('drops a link with an end outside an isolated branch', () => {
    const v = pruneToVisible(tree, new Uint8Array(tree.count).fill(1), at('b'))
    expect(resolveLinks(pairs('c', 'e'), tree.parent, v.fromSource).length).toBe(0)
  })
})

describe('resolveLinkSet', () => {
  // a ─┬─ b ── c
  //    └─ d ── e
  const closed = (...ids: string[]): Int32Array => {
    const open = new Uint8Array(tree.count).fill(1)
    for (const id of ids) open[at(id)] = 0
    return pruneToVisible(tree, open).fromSource
  }
  const style = {
    arrows: Uint8Array.from([1, 1, 1]),
    labels: ['Mentor', 'Mentor', 'On loan'],
    colors: ['#f00', '#f00', '#0f0'],
  }

  it('keeps every link apart while both ends are on screen', () => {
    const all = pruneToVisible(tree, new Uint8Array(tree.count).fill(1))
    const set = resolveLinkSet(pairs('c', 'e', 'e', 'c', 'b', 'd'), style, tree.parent, all.fromSource)
    expect(set.pairs.length).toBe(6)
    expect(set.labels).toEqual(['Mentor', 'Mentor', 'On loan'])
    expect(set.folded).toBe(null)
  })

  it('draws links that only meet because branches are closed as one, with a count', () => {
    // With `b` and `d` closed, c -> e and e -> c both become b <-> d.
    const set = resolveLinkSet(pairs('c', 'e', 'e', 'c'), style, tree.parent, closed('b', 'd'))
    expect(set.pairs.length).toBe(2)
    expect(set.labels).toEqual(['Mentor ×2'])
    expect(set.colors).toEqual(['#f00'])
    // Both ends folded; no arrowheads, since the two disagree on direction.
    expect(Array.from(set.folded!)).toEqual([3])
    expect(set.arrows).toBe(null)
  })

  it('names every label once, and drops the colour, when the merged links differ', () => {
    const set = resolveLinkSet(pairs('c', 'e', 'e', 'c', 'c', 'e'), style, tree.parent, closed('b', 'd'))
    expect(set.labels).toEqual(['Mentor ×2 · On loan'])
    expect(set.colors).toBe(null)
  })
})

describe('linkPath', () => {
  /** Every point a path passes through or bends toward, in order. */
  const points = (d: number[]): Array<[number, number]> => {
    const out: Array<[number, number]> = []
    for (let j = 0; j < d.length;) {
      const op = d[j]!
      const n = op === LINK_MOVE || op === LINK_LINE ? 1 : op === LINK_QUAD ? 2 : 3
      for (let q = 0; q < n; q++) out.push([d[j + 1 + q * 2]!, d[j + 2 + q * 2]!])
      j += 1 + n * 2
    }
    return out
  }
  const first = (d: number[]): [number, number] => points(d)[0]!
  const last = (d: number[]): [number, number] => points(d).at(-1)!

  // Top-down rows, 100x40 boxes, a 60-unit gap between rows:
  //   0 at (0, 0)      1 at (400, 0)       — row one, siblings under nothing
  //   2 at (0, 100)    3 at (400, 100)     — row two, 2 under 0 and 3 under 1
  const rows = Float64Array.from([0, 0, 100, 40, 400, 0, 100, 40, 0, 100, 100, 40, 400, 100, 100, 40])
  const parent = Int32Array.from([-1, -1, 0, 1])
  const route = (from: number, to: number, slot = 0, horizontal = false): number[] =>
    linkPath(rows, parent, null, from, to, 'tiered', horizontal, false, slot)

  it('leaves a row through its far side and enters the next through its near side, off the middle', () => {
    const d = route(0, 3)
    expect(first(d)).toEqual([80, 40]) // bottom of 0, toward 3
    expect(last(d)).toEqual([432, 100]) // top of 3, toward 0
    // Square-on: the first and last legs run along the growth axis.
    expect(points(d)[1]![0]).toBe(80)
    expect(points(d).at(-2)![0]).toBe(432)
  })

  it('crosses the gap off its middle, where the tree runs its crossbars', () => {
    // The first corner sits on the lane: the run across the gap.
    const lane = points(route(0, 3))[2]![1]
    expect(lane).toBeGreaterThan(40)
    expect(lane).toBeLessThan(100)
    expect(Math.abs(lane - 70)).toBeGreaterThan(10)
  })

  it('arrives at each box on a straight stretch, not on the bend', () => {
    // The last op is a LINE into the box; the corner before it ends short of
    // the box, so an arrowhead has a straight leg to sit on.
    const d = route(0, 3)
    expect(d.at(-3)).toBe(LINK_LINE)
    const [, cornerEnd] = points(d).at(-2)!
    expect(100 - cornerEnd).toBeGreaterThan(0)
  })

  it('runs two links through the same gap on different lanes', () => {
    const lane = (d: number[]): number => points(d)[2]![1]
    expect(lane(route(0, 3, 0))).not.toBe(lane(route(0, 3, 1)))
  })

  it('counts lanes per gap, so a link alone in its gap gets the first lane', () => {
    // 0 -> 3 and 1 -> 2 share the gap above row two; 2 -> 3 runs in the same
    // gap too (above row two). A link in a different gap would start again.
    const { slots } = linkPaths(
      rows,
      parent,
      null,
      Int32Array.from([0, 3, 1, 2, 2, 3]),
      'tiered',
      false,
      false,
    )
    expect(slots).toEqual([0, 1, 2])
    const below = Float64Array.from([...rows, 0, 200, 100, 40, 400, 200, 100, 40])
    const deeper = Int32Array.from([-1, -1, 0, 1, 2, 3])
    const split = linkPaths(below, deeper, null, Int32Array.from([0, 3, 4, 5]), 'tiered', false, false)
    expect(split.slots).toEqual([0, 0])
  })

  it('bridges two boxes in one row through the gap above it, not through the row', () => {
    for (const [, y] of points(route(2, 3))) expect(y).toBeLessThanOrEqual(100)
    expect(Math.min(...points(route(2, 3)).map(([, y]) => y))).toBeGreaterThan(40)
  })

  it('comes out as a different path each way between the same pair', () => {
    expect(route(0, 3)).not.toEqual(route(3, 0))
  })

  it('swaps the axes for a horizontal chart', () => {
    // Same boxes read as columns: 0 then 1 along x are in different "rows".
    const d = route(0, 1, 0, true)
    expect(first(d)[0]).toBe(100) // right side of 0
    expect(last(d)[0]).toBe(400) // left side of 1
  })

  it('brackets a list beyond the rows, never across them', () => {
    const list = Float64Array.from([0, 0, 200, 20, 20, 60, 180, 20])
    const d = linkPath(list, Int32Array.from([-1, 0]), null, 0, 1, 'folder', false, false, 0)
    expect(first(d)).toEqual([200, 10])
    expect(last(d)).toEqual([200, 70])
    for (const [x] of points(d)) expect(x).toBeGreaterThanOrEqual(200)
  })

  it('puts the label on the longest straight run and finds how each end is reached', () => {
    const m = linkMarks([LINK_MOVE, 0, 0, LINK_LINE, 0, 10, LINK_LINE, 30, 10])
    expect([m.mx, m.my]).toEqual([15, 10])
    // Arrives at the `to` end travelling +x, at the `from` end (backwards) -y.
    expect([m.edx, m.edy]).toEqual([1, 0])
    expect([m.sdx, m.sdy]).toEqual([0, -1])
    expect(linkMarks([LINK_MOVE, 0, 0, LINK_LINE, 40, 0], 0.25).mx).toBe(10)
  })

  it('aims an arrowhead along the curve, however short the leg into the box', () => {
    // A rounded corner that starts right on the end: the tangent there is the
    // corner's control point, straight up, not the diagonal to the next sample.
    const m = linkMarks([LINK_MOVE, 0, 0, LINK_QUAD, 0, 5, 5, 5, LINK_LINE, 50, 5])
    expect(m.sdx).toBeCloseTo(0)
    expect(m.sdy).toBeCloseTo(-1)
  })

  it('sits on the middle of a sector rather than its bounding box', () => {
    // [cx, cy, r0, r1, a0, a1]: a ring from 10 to 20 around (0, 0), quarter turns.
    const sectors = Float64Array.from([0, 0, 10, 20, 0, Math.PI / 2, 0, 0, 10, 20, Math.PI, Math.PI * 1.5])
    const d = linkPath(new Float64Array(8), Int32Array.from([-1, -1]), sectors, 0, 1, 'none', false, false, 0)
    expect(Math.hypot(...first(d))).toBeCloseTo(15)
    expect(Math.hypot(...last(d))).toBeCloseTo(15)
  })
})

describe('toSVG with links', () => {
  const base = {
    boxes: Float64Array.from([0, 0, 100, 40, 200, 0, 100, 40]),
    parent: Int32Array.from([-1, -1]),
    labels: ['x', 'y'],
    bounds: { minX: 0, minY: 0, maxX: 300, maxY: 40 },
    horizontal: false,
    rtl: false,
    edgeStyle: 'tiered' as const,
    hasHidden: null,
    sectors: null,
    branchOf: null,
    branchDepth: null,
  }

  it('draws one dashed path for the links, and none without them', () => {
    expect(toSVG(base)).not.toContain('class="k"')
    const svg = toSVG({ ...base, links: Int32Array.from([0, 1]) })
    expect(svg.match(/<path class="k" d="M[^"]+"\/>/g)?.length).toBe(1)
    expect(svg).toContain('stroke-dasharray:5 4')
  })

  it('draws a link with its own colour apart from the rest, in that colour', () => {
    const svg = toSVG({
      ...base,
      links: Int32Array.from([0, 1, 1, 0]),
      linkArrows: Uint8Array.from([1, 1]),
      linkLabels: [null, 'mentor'],
      linkColors: [null, '#ec4899'],
    })
    // The first stays in the shared, class-coloured path; the second gets its own.
    expect(svg.match(/<path class="k" d=/g)?.length).toBe(1)
    expect(svg).toContain('<path class="k" style="stroke:#ec4899"')
    expect(svg).toContain('<path class="ka" style="fill:#ec4899"')
    expect(svg).toContain('<rect class="kp" style="stroke:#ec4899"')
  })

  it('cannot be broken out of by a colour string', () => {
    const svg = toSVG({ ...base, links: Int32Array.from([0, 1]), linkColors: ['red"/><script>x</script>'] })
    expect(svg).not.toContain('<script>')
    expect(svg).not.toContain('red"/>')
    const styled = toSVG({
      ...base,
      links: Int32Array.from([0, 1]),
      linkColors: ['red;fill:url(https://x/y)'],
    })
    expect(styled).not.toContain('url(')
    expect(styled).not.toContain('red;')
  })

  it('draws arrowheads and a label pill when a link has them', () => {
    const svg = toSVG({
      ...base,
      links: Int32Array.from([0, 1]),
      linkArrows: Uint8Array.from([3]),
      linkLabels: ['mentor & <b>'],
    })
    // Both ends: two closed triangles in one path.
    expect(svg.match(/<path class="ka" d="([^"]+)"/)?.[1]?.match(/Z/g)?.length).toBe(2)
    expect(svg).toContain('<rect class="kp"')
    expect(svg).toContain('>mentor &amp; &lt;b&gt;</text>')
    // An end standing in for a hidden node gets a ring, not an arrowhead.
    const folded = toSVG({
      ...base,
      links: Int32Array.from([0, 1]),
      linkArrows: Uint8Array.from([3]),
      linkFolded: Uint8Array.from([1]),
    })
    expect(folded.match(/<path class="ka" d="([^"]+)"/)?.[1]?.match(/Z/g)?.length).toBe(1)
    expect(folded.match(/<circle class="kr"/g)?.length).toBe(1)
    const plain = toSVG({ ...base, links: Int32Array.from([0, 1]) })
    expect(plain).not.toContain('class="ka"')
    expect(plain).not.toContain('class="kp"')
  })
})

describe('linkLabelPoint', () => {
  // M 0,0 L 1000,0: a straight link much longer than the view.
  const d = [LINK_MOVE, 0, 0, LINK_LINE, 1000, 0]

  it('keeps the usual spot when it is in view', () => {
    expect(linkLabelPoint(d, 0.5, 0, -10, 1000, 10)).toEqual({ x: 500, y: 0 })
  })

  it('sticks to the point in view nearest its usual spot when that spot is not', () => {
    expect(linkLabelPoint(d, 0.5, 700, -10, 900, 10)).toEqual({ x: 700, y: 0 })
    expect(linkLabelPoint(d, 0.5, 100, -10, 300, 10)).toEqual({ x: 300, y: 0 })
  })

  it('gives up when no part of the link is in view', () => {
    expect(linkLabelPoint(d, 0.5, 0, 50, 1000, 100)).toBe(null)
  })
})

describe('a link with an end in a stacked column', () => {
  // A head over one column of three cards, plus a card in a second column.
  // [x, y, w, h] per node: 0 head, 1-3 column one, 4 column two.
  const boxes = Float64Array.from([
    100, 0, 100, 40, 16, 88, 100, 40, 16, 140, 100, 40, 16, 192, 100, 40, 148, 88, 100, 40,
  ])
  const parent = Int32Array.from([-1, 0, 0, 0, 0])
  const stacked = Uint8Array.from([0, 1, 1, 1, 1])

  it('brackets two cards of one column beside it, never through the card between them', () => {
    const d = linkPath(boxes, parent, null, 1, 3, 'tiered', false, false, 0, stacked)
    expect(d[0]).toBe(LINK_MOVE)
    // Leaves and enters on the trailing edge, at each card's middle.
    expect([d[1], d[2]]).toEqual([116, 108])
    expect(d.slice(-2)).toEqual([116, 212])
    // The bulge stays right of the column, inside the gap before the next one.
    const bulge = Math.max(d[4]!, d[6]!)
    expect(bulge).toBeGreaterThan(116)
    expect(bulge).toBeLessThan(148)
  })

  it('crosses between columns side to side', () => {
    const d = linkPath(boxes, parent, null, 3, 4, 'tiered', false, false, 0, stacked)
    expect(d[1]).toBe(116) // out of the right side of the lower-left card
    expect(d[d.length - 2]).toBe(148) // into the left side of the other one
  })

  it('routes as before when no end is stacked', () => {
    const plain = linkPath(boxes, parent, null, 1, 4, 'tiered', false, false, 0)
    const none = linkPath(boxes, parent, null, 1, 4, 'tiered', false, false, 0, new Uint8Array(5))
    expect(none).toEqual(plain)
  })
})
