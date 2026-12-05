import { describe, expect, it } from 'vitest'
import { normalize } from './tree.js'
import { pruneToVisible, resolveLinks } from './visible.js'
import { LINK_LINE, LINK_MOVE, LINK_QUAD, linkPath } from './render/edge-geometry.js'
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

  it('drops a link with an end outside an isolated branch', () => {
    const v = pruneToVisible(tree, new Uint8Array(tree.count).fill(1), at('b'))
    expect(resolveLinks(pairs('c', 'e'), tree.parent, v.fromSource).length).toBe(0)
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

  it('runs two links through the same gap on different lanes', () => {
    const lane = (d: number[]): number => points(d)[2]![1]
    expect(lane(route(0, 3, 0))).not.toBe(lane(route(0, 3, 1)))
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
    labelSpace: 0,
    hasHidden: null,
    sectors: null,
    angles: null,
    branchOf: null,
    branchDepth: null,
  }

  it('draws one dashed path for the links, and none without them', () => {
    expect(toSVG(base)).not.toContain('class="k"')
    const svg = toSVG({ ...base, links: Int32Array.from([0, 1]) })
    expect(svg.match(/<path class="k" d="M[^"]+"\/>/g)?.length).toBe(1)
    expect(svg).toContain('stroke-dasharray:5 4')
  })
})
