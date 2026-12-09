import { describe, expect, it } from 'vitest'
import { normalize } from '../tree.js'
import type { NodeData } from '../types.js'
import { layout } from './tidy.js'
import { STACK_CHILD } from './stack.js'
import { GROUP_PAD, GROUP_TITLE, groupTitlesFor, titleSideFor, type GroupSide } from './groups.js'

const W = 100
const H = 40
const OPTS = { spacingX: 16, spacingY: 48 }
/** What the side with the title strip is padded by. */
const TITLE = GROUP_PAD + GROUP_TITLE

const sizesFor = (n: number): Float64Array => {
  const s = new Float64Array(n * 2)
  for (let i = 0; i < n; i++) {
    s[i * 2] = W
    s[i * 2 + 1] = H
  }
  return s
}
interface Rect {
  x: number
  y: number
  w: number
  h: number
}
const box = (boxes: Float64Array, i: number): Rect => ({
  x: boxes[i * 4]!,
  y: boxes[i * 4 + 1]!,
  w: boxes[i * 4 + 2]!,
  h: boxes[i * 4 + 3]!,
})
const overlap = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
function union(...rects: Rect[]): Rect {
  const x0 = Math.min(...rects.map((r) => r.x))
  const y0 = Math.min(...rects.map((r) => r.y))
  const x1 = Math.max(...rects.map((r) => r.x + r.w))
  const y1 = Math.max(...rects.map((r) => r.y + r.h))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
/** How far `outer` reaches past `inner` on each side. */
const pads = (outer: Rect, inner: Rect) => ({
  top: inner.y - outer.y,
  right: outer.x + outer.w - (inner.x + inner.w),
  bottom: outer.y + outer.h - (inner.y + inner.h),
  left: inner.x - outer.x,
})

function laid(data: NodeData[], starts: string[], titleSide: GroupSide = 'top', stackOn?: string) {
  const tree = normalize(data)
  const start = new Uint8Array(tree.count)
  for (const id of starts) start[tree.idToIndex.get(id)!] = 1
  const columns = new Uint8Array(tree.count)
  if (stackOn !== undefined) columns[tree.idToIndex.get(stackOn)!] = 3
  const result = layout(tree, sizesFor(tree.count), {
    ...OPTS,
    groups: { start, titleSide },
    stack: stackOn === undefined ? null : { columns, rows: 6 },
  })
  const index = (id: string): number => tree.idToIndex.get(id)!
  return {
    tree,
    result,
    index,
    at: (id: string) => box(result.boxes, index(id)),
    rect: (id: string) => box(result.groups!, index(id)),
  }
}

const team = (head: string, parent: string | undefined, ...people: string[]): NodeData[] => [
  parent === undefined ? { id: head } : { id: head, parentId: parent },
  ...people.map((id) => ({ id, parentId: head })),
]

describe('group layout', () => {
  it('is exactly tidy when nothing starts a group', () => {
    const data = [...team('r', undefined, 'g', 's'), ...team('g', 'r', 'a', 'b').slice(1)]
    const tree = normalize(data)
    const plain = layout(tree, sizesFor(tree.count), OPTS)
    const none = layout(tree, sizesFor(tree.count), {
      ...OPTS,
      groups: { start: new Uint8Array(tree.count), titleSide: 'top' },
    })
    expect(none.boxes).toEqual(plain.boxes)
    expect(none.groups).toBeUndefined()
  })

  it('boxes a group head and its team as one padded block, title strip on top', () => {
    const { at, rect } = laid([...team('r', undefined, 'g'), ...team('g', 'r', 'a', 'b').slice(1)], ['g'])
    expect(pads(rect('g'), union(at('g'), at('a'), at('b')))).toEqual({
      top: TITLE,
      right: GROUP_PAD,
      bottom: GROUP_PAD,
      left: GROUP_PAD,
    })
    expect(at('g').y - rect('g').y).toBe(TITLE)
  })

  it('never lets a sibling into a block, and keeps the spacing between them', () => {
    const { at, rect } = laid(
      [...team('r', undefined, 'g', 's'), ...team('g', 'r', 'a', 'b', 'c').slice(1)],
      ['g'],
    )
    const g = rect('g')
    const s = at('s')
    expect(overlap(g, s)).toBe(false)
    const gap = s.x >= g.x + g.w ? s.x - (g.x + g.w) : g.x - (s.x + s.w)
    expect(gap).toBeGreaterThanOrEqual(OPTS.spacingX - 1e-9)
  })

  it('puts the top of a block level with its siblings’ cards', () => {
    const { at, rect } = laid(
      [...team('r', undefined, 'g', 's'), ...team('g', 'r', 'a', 'b', 'c').slice(1)],
      ['g'],
    )
    expect(rect('g').y).toBe(at('s').y)
  })

  it('nests a group inside a group, with room for both titles', () => {
    const { at, rect } = laid(
      [
        ...team('r', undefined, 'p'),
        ...team('p', 'r', 'c', 'm').slice(1),
        ...team('m', 'p', 'x', 'y').slice(1),
      ],
      ['p', 'm'],
    )
    const inner = pads(rect('p'), rect('m'))
    expect(inner.top).toBeGreaterThanOrEqual(TITLE)
    expect(inner.right).toBeGreaterThanOrEqual(GROUP_PAD)
    expect(inner.bottom).toBeGreaterThanOrEqual(GROUP_PAD)
    expect(inner.left).toBeGreaterThanOrEqual(GROUP_PAD)
    expect(overlap(at('c'), rect('m'))).toBe(false)
    expect(pads(rect('m'), union(at('m'), at('x'), at('y')))).toEqual({
      top: TITLE,
      right: GROUP_PAD,
      bottom: GROUP_PAD,
      left: GROUP_PAD,
    })
  })

  it('boxes a closed head as its card, padded', () => {
    const { at, rect } = laid(team('r', undefined, 'g', 's'), ['g'])
    expect(pads(rect('g'), at('g'))).toEqual({
      top: TITLE,
      right: GROUP_PAD,
      bottom: GROUP_PAD,
      left: GROUP_PAD,
    })
  })

  it.each<GroupSide>(['top', 'right', 'bottom', 'left'])('puts the title strip on the %s side', (side) => {
    const { at, rect } = laid(
      [...team('r', undefined, 'g'), ...team('g', 'r', 'a', 'b').slice(1)],
      ['g'],
      side,
    )
    const got = pads(rect('g'), union(at('g'), at('a'), at('b')))
    for (const s of ['top', 'right', 'bottom', 'left'] as const) {
      expect(got[s], s).toBe(s === side ? TITLE : GROUP_PAD)
    }
  })

  it('keeps a group head in a stacked column a block, clear of the cards around it', () => {
    const { at, rect, index, result } = laid(
      [...team('m', undefined, 'p0', 'p1', 'g', 'p2', 'p3', 'p4'), ...team('g', 'm', 'ga', 'gb').slice(1)],
      ['g'],
      'top',
      'm',
    )
    expect(result.stacked?.[index('g')]).toBe(STACK_CHILD)
    const g = rect('g')
    for (const id of ['g', 'ga', 'gb']) {
      const card = at(id)
      expect(card.x).toBeGreaterThanOrEqual(g.x)
      expect(card.y).toBeGreaterThanOrEqual(g.y)
      expect(card.x + card.w).toBeLessThanOrEqual(g.x + g.w)
      expect(card.y + card.h).toBeLessThanOrEqual(g.y + g.h)
    }
    for (const id of ['m', 'p0', 'p1', 'p2', 'p3', 'p4']) expect(overlap(at(id), g), id).toBe(false)
  })
})

describe('titleSideFor', () => {
  it('puts the strip where the screen top lands in the layout’s own space', () => {
    expect(titleSideFor('tb', false)).toBe('top')
    expect(titleSideFor('tb', true)).toBe('top')
    expect(titleSideFor('bt', false)).toBe('bottom')
    expect(titleSideFor('bt', true)).toBe('bottom')
    expect(titleSideFor('lr', false)).toBe('left')
    expect(titleSideFor('rl', false)).toBe('left')
    expect(titleSideFor('lr', true)).toBe('right')
    expect(titleSideFor('rl', true)).toBe('right')
  })
})

describe('groupTitlesFor', () => {
  it('starts a group where the value differs from the group the parent is in', () => {
    const data: NodeData[] = [
      { id: 'ceo' },
      { id: 'd', parentId: 'ceo' },
      { id: 'v', parentId: 'd' },
      { id: 'w', parentId: 'v' },
      { id: 'p', parentId: 'ceo' },
      { id: 'm', parentId: 'p' },
      { id: 'q', parentId: 'm' },
      { id: 'e', parentId: 'ceo' },
      { id: 'n', parentId: 'ceo' },
    ]
    const values: Record<string, unknown> = {
      ceo: 'Exec',
      d: 'Design',
      v: undefined,
      w: 'Design',
      p: 'Product',
      m: 'Mobile',
      q: 'Product',
      e: '',
      n: 42,
    }
    const tree = normalize(data)
    const titles = groupTitlesFor(tree, (i) => values[tree.indexToId[i]!])
    const byId = Object.fromEntries(tree.indexToId.map((id, i) => [id, titles[i]]))
    expect(byId).toEqual({
      ceo: 'Exec',
      d: 'Design',
      v: null,
      w: null,
      p: 'Product',
      m: 'Mobile',
      q: 'Product',
      e: null,
      n: null,
    })
  })

  it('takes a title with its own colours, and starts groups by the title alone', () => {
    const data: NodeData[] = [
      { id: 'ceo' },
      { id: 's', parentId: 'ceo' },
      { id: 't', parentId: 's' },
      { id: 'u', parentId: 'ceo' },
      { id: 'v', parentId: 'ceo' },
    ]
    const sales = { title: 'Sales', fill: 'rgba(59, 130, 246, 0.12)' }
    const values: Record<string, unknown> = {
      s: sales,
      // Same title as the group it is in, other colours: still that group.
      t: { title: 'Sales', fill: 'red' },
      u: { title: '' },
      v: { fill: 'red' },
    }
    const tree = normalize(data)
    const heads = groupTitlesFor(tree, (i) => values[tree.indexToId[i]!])
    const byId = Object.fromEntries(tree.indexToId.map((id, i) => [id, heads[i]]))
    expect(byId).toEqual({ ceo: null, s: sales, t: null, u: null, v: null })
  })
})
