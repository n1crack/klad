import { describe, expect, it, vi } from 'vitest'
import { createChartEngine } from './engine.js'
import { toWireTree } from './worker/protocol.js'
import { normalize } from './tree.js'
import type { Frame, Renderer } from './render/renderer.js'
import { childEndBox } from './render/edge-geometry.js'
import { GROUP_PAD, GROUP_TITLE } from './layout/groups.js'
import type { NodeData } from './types.js'

/** Group boxes through the whole engine: titles in, oriented boxes out. */

const TITLE = GROUP_PAD + GROUP_TITLE

function capturingRenderer(): { renderer: Renderer; last: () => Frame } {
  let frame: Frame | null = null
  return {
    renderer: {
      resize: vi.fn(),
      draw: vi.fn((f: Frame) => {
        frame = f
      }),
      setTheme: vi.fn(),
      stats: { lastDrawCalls: { edgeStrokes: 0, nodes: 0, labels: 0 } },
    },
    last: () => frame!,
  }
}

const sizesFor = (count: number): Float64Array => {
  const s = new Float64Array(count * 2)
  for (let i = 0; i < count; i++) {
    s[i * 2] = 120
    s[i * 2 + 1] = 40
  }
  return s
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}
const rectAt = (a: ArrayLike<number>, i: number): Rect => ({
  x: a[i * 4]!,
  y: a[i * 4 + 1]!,
  w: a[i * 4 + 2]!,
  h: a[i * 4 + 3]!,
})
function union(rects: Rect[]): Rect {
  const x0 = Math.min(...rects.map((r) => r.x))
  const y0 = Math.min(...rects.map((r) => r.y))
  const x1 = Math.max(...rects.map((r) => r.x + r.w))
  const y1 = Math.max(...rects.map((r) => r.y + r.h))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** ceo → d ("Design") → a, b; ceo → s. */
const DATA: NodeData[] = [
  { id: 'ceo' },
  { id: 'd', parentId: 'ceo' },
  { id: 'a', parentId: 'd' },
  { id: 'b', parentId: 'd' },
  { id: 's', parentId: 'ceo' },
]

function engineWith(data: NodeData[], titles: Record<string, string> | null) {
  const { renderer, last } = capturingRenderer()
  const engine = createChartEngine(renderer)
  const tree = normalize(data)
  const groupTitles = titles === null ? null : tree.indexToId.map((id) => titles[id] ?? null)
  const load = (next: (string | null)[] | null): void =>
    engine.setData(
      toWireTree(tree),
      sizesFor(tree.count),
      tree.indexToId.slice(),
      new Uint8Array(tree.count).fill(1),
      null,
      null,
      null,
      null,
      next,
    )
  load(groupTitles)
  engine.setViewport(4000, 4000, 1)
  engine.setCamera({ x: 0, y: 0, k: 1 })
  /** A drawn node's pruned index, by id (labels are the ids). */
  const at = (id: string): number => last().labels.indexOf(id)
  const card = (id: string): Rect => rectAt(last().boxes, at(id))
  return { engine, tree, last, at, card, load }
}

describe('group boxes in the engine', () => {
  it('puts no groups in the frame when there are no titles', () => {
    const plain = engineWith(DATA, null)
    plain.engine.render(0)
    expect(plain.last().groups).toBeNull()
    const none = engineWith(DATA, {})
    none.engine.render(0)
    expect(none.last().groups).toBeNull()
    expect(Array.from(none.last().boxes)).toEqual(Array.from(plain.last().boxes))
  })

  it('puts one group in the frame, titled, around its cards', () => {
    const { engine, last, at, card } = engineWith(DATA, { d: 'Design' })
    engine.render(0)
    const groups = last().groups!
    expect(groups.count).toBe(1)
    expect(groups.titles).toEqual(['Design'])
    expect(groups.slotOf[at('d')]).toBe(0)
    expect(groups.slotOf[at('a')]).toBe(-1)
    expect(groups.slotOf[at('s')]).toBe(-1)
    const rect = rectAt(groups.boxes, 0)
    const inside = union([card('d'), card('a'), card('b')])
    expect(inside.y - rect.y).toBeCloseTo(TITLE, 6)
    expect(inside.x - rect.x).toBeCloseTo(GROUP_PAD, 6)
    expect(groups.alpha[0]).toBe(1)
  })

  it.each([
    ['tb', false],
    ['bt', false],
    ['lr', false],
    ['rl', false],
    ['lr', true],
  ] as const)('puts the title strip on the screen top in %s (rtl %s)', (orientation, rtl) => {
    const { engine, last, card } = engineWith(DATA, { d: 'Design' })
    engine.setOptions({ orientation, rtl })
    engine.render(0)
    const rect = rectAt(last().groups!.boxes, 0)
    const inside = union([card('d'), card('a'), card('b')])
    expect(inside.y - rect.y, 'top').toBeCloseTo(TITLE, 6)
    expect(rect.y + rect.h - (inside.y + inside.h), 'bottom').toBeCloseTo(GROUP_PAD, 6)
    expect(inside.x - rect.x, 'left').toBeCloseTo(GROUP_PAD, 6)
    expect(rect.x + rect.w - (inside.x + inside.w), 'right').toBeCloseTo(GROUP_PAD, 6)
  })

  it('ends the connector into a group head at its box, and keeps it on screen there', () => {
    // A head off-centre in its block: `a` on the left, a wide `e` on the
    // right, `s` left of the block — so the connector runs down at the
    // block's middle, outside the span between the parent and the head card.
    const data: NodeData[] = [
      { id: 'ceo' },
      { id: 's', parentId: 'ceo' },
      { id: 'd', parentId: 'ceo' },
      { id: 'a', parentId: 'd' },
      { id: 'e', parentId: 'd' },
      ...[1, 2, 3, 4, 5].map((k) => ({ id: `e${k}`, parentId: 'e' })),
    ]
    const { engine, last, at, card } = engineWith(data, { d: 'Design' })
    engine.render(0)
    const groups = last().groups!
    const rect = rectAt(groups.boxes, 0)
    const end = childEndBox(new Float64Array(4), last().boxes, at('d'), groups)
    expect(Array.from(end)).toEqual([rect.x, rect.y, rect.w, rect.h])
    expect(Array.from(childEndBox(new Float64Array(4), last().boxes, at('a'), groups))).toEqual(
      Object.values(card('a')),
    )

    const midX = rect.x + rect.w / 2
    const ceo = card('ceo')
    const head = card('d')
    // The point is on the connector, and off the span the card alone gives.
    expect(midX).toBeGreaterThan(Math.max(ceo.x + ceo.w / 2, head.x + head.w / 2))
    engine.setViewport(8, 8, 1)
    engine.setCamera({ x: -(midX - 4), y: -(rect.y - 8), k: 1 })
    engine.render(0)
    const f = last()
    expect(Array.from(f.edges.subarray(0, f.edgeCount))).toContain(at('d'))
  })

  it('draws no box for a group whose head is not shown', () => {
    const { engine, last, tree } = engineWith(DATA, { d: 'Design' })
    engine.setIsolate(tree.idToIndex.get('a')!)
    expect(() => engine.render(0)).not.toThrow()
    expect(last().groups).toBeNull()
  })

  it('relayouts when the titles change', () => {
    const { engine, last, load } = engineWith(DATA, { d: 'Design' })
    engine.render(0)
    expect(last().groups).not.toBeNull()
    load(null)
    engine.render(0)
    expect(last().groups).toBeNull()
    const plain = engineWith(DATA, null)
    plain.engine.render(0)
    expect(Array.from(last().boxes)).toEqual(Array.from(plain.last().boxes))
  })
})
