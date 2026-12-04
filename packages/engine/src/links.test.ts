import { describe, expect, it } from 'vitest'
import { normalize } from './tree.js'
import { pruneToVisible, resolveLinks } from './visible.js'
import { linkCurve } from './render/edge-geometry.js'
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

describe('linkCurve', () => {
  // Two 100x40 boxes side by side, centres at (50, 20) and (250, 20).
  const boxes = Float64Array.from([0, 0, 100, 40, 200, 0, 100, 40])

  it('starts and ends on the edges of the boxes, not at their centres', () => {
    const c = linkCurve(boxes, null, 0, 1)
    const onEdge = (x: number, y: number, bx: number): boolean =>
      Math.abs(x - bx) < 1e-9 ||
      Math.abs(x - (bx + 100)) < 1e-9 ||
      Math.abs(y) < 1e-9 ||
      Math.abs(y - 40) < 1e-9
    expect(onEdge(c.sx, c.sy, 0)).toBe(true)
    expect(onEdge(c.ex, c.ey, 200)).toBe(true)
  })

  it('bows to the left of the direction of travel', () => {
    // Travelling +x on a y-down canvas, left is up: a smaller y.
    expect(linkCurve(boxes, null, 0, 1).qy).toBeLessThan(20)
    expect(linkCurve(boxes, null, 1, 0).qy).toBeGreaterThan(20)
  })

  it('sits on the middle of a sector rather than its bounding box', () => {
    // [cx, cy, r0, r1, a0, a1]: a ring from 10 to 20 around (0, 0), quarter turns.
    const sectors = Float64Array.from([0, 0, 10, 20, 0, Math.PI / 2, 0, 0, 10, 20, Math.PI, Math.PI * 1.5])
    const c = linkCurve(new Float64Array(8), sectors, 0, 1)
    expect(Math.hypot(c.sx, c.sy)).toBeCloseTo(15)
    expect(Math.hypot(c.ex, c.ey)).toBeCloseTo(15)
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
    expect(svg.match(/<path class="k" d="M[^"]+Q[^"]+"\/>/g)?.length).toBe(1)
    expect(svg).toContain('stroke-dasharray:5 4')
  })
})
