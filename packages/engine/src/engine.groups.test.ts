import { describe, expect, it, vi } from 'vitest'
import { createChartEngine } from './engine.js'
import { toWireTree } from './worker/protocol.js'
import { normalize } from './tree.js'
import type { Frame, Renderer } from './render/renderer.js'
import { childEndBox } from './render/edge-geometry.js'
import { GROUP_PAD, GROUP_TITLE, type GroupHead } from './layout/groups.js'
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

function engineWith(data: NodeData[], titles: Record<string, GroupHead> | null) {
  const { renderer, last } = capturingRenderer()
  const engine = createChartEngine(renderer)
  const tree = normalize(data)
  const groupTitles = titles === null ? null : tree.indexToId.map((id) => titles[id] ?? null)
  const load = (next: (GroupHead | null)[] | null): void =>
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
    const end = new Float64Array(4)
    expect(childEndBox(end, last().boxes, at('d'), groups)).toBe(true)
    expect(Array.from(end)).toEqual([rect.x, rect.y, rect.w, rect.h])
    expect(childEndBox(end, last().boxes, at('a'), groups)).toBe(false)
    expect(Array.from(end)).toEqual(Object.values(card('a')))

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

/** `TRANSITION_DURATION_MS` in engine.ts, as `engine.test.ts` mirrors it. */
const TRANSITION_MS = 390

describe('group boxes through expand and collapse', () => {
  function animated(data: NodeData[], titles: Record<string, GroupHead>) {
    const made = engineWith(data, titles)
    made.engine.setAnimate(true)
    const id = (name: string): number => made.tree.idToIndex.get(name)!
    /** The drawn box of the group `head` starts, this frame. */
    const groupOf = (head: string): Rect => {
      const g = made.last().groups!
      return rectAt(g.boxes, g.slotOf[made.at(head)]!)
    }
    const alphaOf = (head: string): number => {
      const g = made.last().groups!
      return g.alpha[g.slotOf[made.at(head)]!]!
    }
    return { ...made, id, groupOf, alphaOf }
  }
  const area = (r: Rect): number => r.w * r.h
  const inside = (inner: Rect, outer: Rect): boolean =>
    inner.x >= outer.x - 1e-6 &&
    inner.y >= outer.y - 1e-6 &&
    inner.x + inner.w <= outer.x + outer.w + 1e-6 &&
    inner.y + inner.h <= outer.y + outer.h + 1e-6

  it('grows a group box with its head when it opens', () => {
    const { engine, id, groupOf } = animated(DATA, { d: 'Design' })
    engine.setOpen(id('d'), false)
    engine.render(1000)
    const closed = groupOf('d')
    engine.setOpen(id('d'), true)
    const seen: Rect[] = []
    for (const p of [0, 0.25, 0.5, 0.75]) {
      engine.render(1000 + p * TRANSITION_MS)
      seen.push(groupOf('d'))
    }
    engine.render(1000 + TRANSITION_MS + 1)
    const open = groupOf('d')
    expect(seen[0]!.w).toBeCloseTo(closed.w, 6)
    expect(seen[0]!.h).toBeCloseTo(closed.h, 6)
    for (let k = 1; k < seen.length; k++)
      expect(area(seen[k]!)).toBeGreaterThanOrEqual(area(seen[k - 1]!) - 1e-6)
    expect(area(open)).toBeGreaterThan(area(closed))
  })

  it('keeps the leaving cards inside while a group closes', () => {
    const { engine, id, groupOf, last } = animated(DATA, { d: 'Design' })
    engine.render(1000)
    engine.setOpen(id('d'), false)
    let checked = 0
    for (const p of [0, 0.1, 0.25, 0.4, 0.6, 0.8, 0.95]) {
      engine.render(1000 + p * TRANSITION_MS)
      const rect = groupOf('d')
      const f = last()
      // The ones a viewer can see: a ghost that has faded out has nothing to
      // keep inside.
      for (let g = 0; g < f.ghostCount; g++) {
        if (f.ghostAlpha[g]! <= 0) continue
        expect(inside(rectAt(f.ghostBoxes, g), rect), `ghost ${g} at ${p}`).toBe(true)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(0)
    engine.render(1000 + TRANSITION_MS + 1)
    const closed = groupOf('d')
    const { engine: other, id: oid, groupOf: otherGroup } = animated(DATA, { d: 'Design' })
    other.setOpen(oid('d'), false)
    other.render(0)
    expect(closed).toEqual(otherGroup('d'))
  })

  it('never snaps when the group runs off the screen', () => {
    const { engine, id, groupOf } = animated(DATA, { d: 'Design' })
    engine.render(1000)
    const open = groupOf('d')
    engine.setViewport(open.w / 2, open.h, 1)
    engine.setCamera({ x: -open.x, y: -open.y, k: 1 })
    engine.render(1000)
    engine.setOpen(id('d'), false)
    // The transition starts at the first frame after the toggle.
    engine.render(1000)
    engine.render(1000 + TRANSITION_MS * 0.75)
    const mid = groupOf('d')
    engine.render(1000 + TRANSITION_MS + 1)
    const closed = groupOf('d')
    expect(mid.w).toBeLessThan(open.w)
    expect(mid.w).toBeGreaterThan(closed.w)
  })

  it('brings a nested group in with its head', () => {
    const data: NodeData[] = [
      { id: 'ceo' },
      { id: 'd', parentId: 'ceo' },
      { id: 'b', parentId: 'd' },
      { id: 'a', parentId: 'd' },
      { id: 'a1', parentId: 'a' },
      { id: 'a2', parentId: 'a' },
    ]
    const { engine, id, groupOf, alphaOf, card } = animated(data, { d: 'Design', a: 'Team' })
    engine.setOpen(id('d'), false)
    engine.render(1000)
    engine.setOpen(id('d'), true)
    engine.render(1000)
    expect(groupOf('a')).toEqual(card('a'))
    expect(alphaOf('a')).toBeLessThan(1)
    engine.render(1000 + TRANSITION_MS + 1)
    expect(alphaOf('a')).toBe(1)
    expect(area(groupOf('a'))).toBeGreaterThan(area(card('a')))
  })

  it('keeps a group’s own colours while it closes and while it leaves', () => {
    const data: NodeData[] = [
      { id: 'ceo' },
      { id: 'd', parentId: 'ceo' },
      { id: 'b', parentId: 'd' },
      { id: 'a', parentId: 'd' },
      { id: 'a1', parentId: 'a' },
    ]
    const design = { title: 'Design', stroke: '#3b82f6' }
    const team = { title: 'Team', fill: 'rgba(22, 163, 74, 0.1)' }
    const { engine, id, last } = animated(data, { d: design, a: team })
    engine.render(1000)
    engine.setOpen(id('d'), false)
    engine.render(1000 + TRANSITION_MS / 2)
    const g = last().groups!
    const styleOf = (title: string) => g.styles[g.titles.indexOf(title)]
    // Team is on its way out, drawn after the groups that stay.
    expect(g.titles).toEqual(['Design', 'Team'])
    expect(styleOf('Design')).toEqual(design)
    expect(styleOf('Team')).toEqual(team)
  })

  it('turns round from where the box is when toggled again mid-way', () => {
    const { engine, id, groupOf } = animated(DATA, { d: 'Design' })
    engine.render(1000)
    engine.setOpen(id('d'), false)
    const t = 1000 + TRANSITION_MS * 0.8
    engine.render(t)
    const before = groupOf('d')
    engine.setOpen(id('d'), true)
    engine.render(t)
    const after = groupOf('d')
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
    expect(after.w).toBeCloseTo(before.w, 6)
    expect(after.h).toBeCloseTo(before.h, 6)
  })
})

describe('group titles stuck over HTML cards', () => {
  /** The Design group scrolled 40px above the view, with the cards as HTML or not. */
  function scrolled(overlayCards: boolean, k = 1) {
    const made = engineWith(DATA, { d: 'Design' })
    made.engine.setOptions({ overlayCards })
    made.engine.render(0)
    const r = rectAt(made.last().groups!.boxes, 0)
    made.engine.setCamera({ x: 0, y: -(r.y + 40) * k, k })
    made.engine.render(1)
    return made
  }

  it('hands the host the stuck titles when the cards are HTML', () => {
    const { engine, last, tree } = scrolled(true)
    expect(last().groupTitlesInDom).toBe(true)
    const stuck = engine.lastStuckGroupTitles!
    expect(stuck).toHaveLength(5)
    expect(stuck[0]).toBe(tree.idToIndex.get('d'))
    expect(stuck[3]).toBeCloseTo(4 + GROUP_TITLE / 2, 6)
    expect(stuck[4]).toBe(1)
  })

  it('hands over nothing when the canvas draws the cards', () => {
    const { engine, last } = scrolled(false)
    expect(last().groupTitlesInDom).toBe(false)
    expect(engine.lastStuckGroupTitles).toBeNull()
  })

  it('hands over nothing when zoomed out past the HTML cards', () => {
    const { engine, last } = scrolled(true, 0.4)
    expect(last().groupTitlesInDom).toBe(false)
    expect(engine.lastStuckGroupTitles).toBeNull()
  })

  it('hands over nothing while every title is in its strip', () => {
    const { engine } = engineWith(DATA, { d: 'Design' })
    engine.setOptions({ overlayCards: true })
    engine.render(0)
    expect(engine.lastStuckGroupTitles).toBeNull()
  })
})

describe('group boxes in the export data', () => {
  it('exports the groups the frame draws at rest', () => {
    const { engine, last } = engineWith(DATA, { d: 'Design' })
    engine.render(0)
    const exported = engine.getExportData().groups!
    const drawn = last().groups!
    expect(exported.count).toBe(1)
    expect(Array.from(exported.boxes)).toEqual(Array.from(drawn.boxes))
    expect(exported.titles).toEqual(drawn.titles)
  })
})
