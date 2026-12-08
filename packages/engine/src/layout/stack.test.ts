import { describe, expect, it } from 'vitest'
import { normalize } from '../tree.js'
import { layout } from './tidy.js'
import {
  STACK_CHILD,
  STACK_NESTED,
  STACK_NONE,
  isInStack,
  stackColumnsFor,
  stackGeometry,
  stacksByDefault,
} from './stack.js'

const W = 100
const H = 40
const sizesFor = (n: number): Float64Array => {
  const s = new Float64Array(n * 2)
  for (let i = 0; i < n; i++) {
    s[i * 2] = W
    s[i * 2 + 1] = H
  }
  return s
}
const box = (boxes: Float64Array, i: number) => ({
  x: boxes[i * 4]!,
  y: boxes[i * 4 + 1]!,
  w: boxes[i * 4 + 2]!,
  h: boxes[i * 4 + 3]!,
})
const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Two managers under one root, one with `team` reports, plus `extra`
 * nodes under the first report. */
function org(team: number, extra = 0) {
  const data = [{ id: 'root' }, { id: 'm1', parentId: 'root' }, { id: 'm2', parentId: 'root' }]
  for (let i = 0; i < team; i++) data.push({ id: `p${i}`, parentId: 'm1' })
  for (let i = 0; i < 3; i++) data.push({ id: `q${i}`, parentId: 'm2' })
  for (let i = 0; i < extra; i++) data.push({ id: `x${i}`, parentId: 'p1' })
  return normalize(data)
}

const opts = { spacingX: 16, spacingY: 48 }

function stacked(tree: ReturnType<typeof normalize>, columns = 3, rows = 6) {
  const cols = stackColumnsFor(
    tree,
    Int32Array.from({ length: tree.count }, (_, i) => i),
    tree,
    null,
    columns,
  )
  return layout(tree, sizesFor(tree.count), {
    ...opts,
    stack: cols === null ? null : { columns: cols, rows },
  })
}

describe('stacked children', () => {
  it('is the plain tidy layout, bit for bit, when nothing is asked to stack', () => {
    const tree = org(20, 3)
    const plain = layout(tree, sizesFor(tree.count), opts)
    const none = layout(tree, sizesFor(tree.count), {
      ...opts,
      stack: { columns: new Uint8Array(tree.count), rows: 6 },
    })
    expect(Array.from(none.boxes)).toEqual(Array.from(plain.boxes))
    expect(none.bounds).toEqual(plain.bounds)
    expect(none.stacked).toBeUndefined()
  })

  it('stacks a manager of leaves and leaves a manager of managers alone', () => {
    const tree = org(20)
    const idx = (id: string) => tree.idToIndex.get(id)!
    expect(stacksByDefault(tree, null, idx('m1'))).toBe(true)
    expect(stacksByDefault(tree, null, idx('root'))).toBe(false)
    // A node whose children are not loaded yet counts as having some.
    const unloaded = new Uint8Array(tree.count)
    for (let i = 0; i < 20; i++) unloaded[idx(`p${i}`)] = 1
    expect(stacksByDefault(tree, unloaded, idx('m1'))).toBe(false)
  })

  it('splits twenty children into three balanced columns, column by column', () => {
    const tree = org(20)
    const r = stacked(tree)
    const idx = (id: string) => tree.idToIndex.get(id)!
    const xs = new Set<number>()
    for (let i = 0; i < 20; i++) xs.add(box(r.boxes, idx(`p${i}`)).x)
    expect(xs.size).toBe(3)
    // 7 + 7 + 6, filled downward first.
    expect(box(r.boxes, idx('p0')).x).toBe(box(r.boxes, idx('p6')).x)
    expect(box(r.boxes, idx('p7')).x).toBeGreaterThan(box(r.boxes, idx('p6')).x)
    expect(box(r.boxes, idx('p6')).y).toBeGreaterThan(box(r.boxes, idx('p5')).y)
    expect(box(r.boxes, idx('p7')).y).toBe(box(r.boxes, idx('p0')).y)
    expect(r.stacked![idx('p0')]).toBe(STACK_CHILD)
    expect(r.stacked![idx('m1')]).toBe(STACK_NONE)
    expect(r.stacked![idx('q0')]).toBe(STACK_CHILD)
  })

  it('takes only the columns it needs', () => {
    const tree = org(4)
    const r = stacked(tree)
    const idx = (id: string) => tree.idToIndex.get(id)!
    const xs = new Set<number>()
    for (let i = 0; i < 4; i++) xs.add(box(r.boxes, idx(`p${i}`)).x)
    expect(xs.size).toBe(1)
  })

  it('centres the parent over its block and puts the block one level below', () => {
    const tree = org(20)
    const r = stacked(tree)
    const idx = (id: string) => tree.idToIndex.get(id)!
    const m1 = box(r.boxes, idx('m1'))
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    for (let i = 0; i < 20; i++) {
      const b = box(r.boxes, idx(`p${i}`))
      minX = Math.min(minX, b.x)
      maxX = Math.max(maxX, b.x + b.w)
      minY = Math.min(minY, b.y)
    }
    const gutter = stackGeometry(opts.spacingX, opts.spacingY).gutter
    expect(m1.x + m1.w / 2).toBeCloseTo((minX - gutter + maxX) / 2)
    expect(minY).toBe(m1.y + m1.h + opts.spacingY)
  })

  it('lets a closed sibling sit right beside the parent’s card, over the room its block leaves', () => {
    // `a` and `c` are managers whose teams are closed: they have reports in
    // the whole tree, none in the tree being laid out — so the root is a
    // manager of managers and keeps its row, and only `b` stacks.
    const shown = [{ id: 'root' }, { id: 'a', parentId: 'root' }, { id: 'b', parentId: 'root' }]
    for (let i = 0; i < 15; i++) shown.push({ id: `p${i}`, parentId: 'b' })
    shown.push({ id: 'c', parentId: 'root' })
    const source = normalize([...shown, { id: 'a1', parentId: 'a' }, { id: 'c1', parentId: 'c' }])
    const tree = normalize(shown)
    const toSource = Int32Array.from(tree.indexToId, (id) => source.idToIndex.get(id)!)
    const r = layout(tree, sizesFor(tree.count), {
      ...opts,
      stack: { columns: stackColumnsFor(tree, toSource, source, null, 3)!, rows: 6 },
    })
    const at = (id: string) => box(r.boxes, tree.idToIndex.get(id)!)
    const [a, b, c] = [at('a'), at('b'), at('c')]
    // Card to card, not card to the edge of a three-column block.
    expect(b.x - (a.x + a.w)).toBeCloseTo(opts.spacingX)
    expect(c.x - (b.x + b.w)).toBeCloseTo(opts.spacingX)
    // …which only holds because the block reaches out under both of them.
    let minX = Infinity
    let maxX = -Infinity
    for (let i = 0; i < 15; i++) {
      const p = at(`p${i}`)
      minX = Math.min(minX, p.x)
      maxX = Math.max(maxX, p.x + p.w)
    }
    expect(minX).toBeLessThan(a.x + a.w)
    expect(maxX).toBeGreaterThan(c.x)
    for (let i = 0; i < tree.count; i++) {
      for (let j = i + 1; j < tree.count; j++) {
        expect(overlap(box(r.boxes, i), box(r.boxes, j))).toBe(false)
      }
    }
  })

  it('lists an open child’s own children under it, in the same column, and keeps every other card in its row', () => {
    const closed = stacked(org(20))
    const tree = org(20, 3)
    const r = stacked(tree)
    const idx = (id: string) => tree.idToIndex.get(id)!
    const p1 = box(r.boxes, idx('p1'))
    const x0 = box(r.boxes, idx('x0'))
    expect(r.stacked![idx('x0')]).toBe(STACK_NESTED)
    expect(x0.x).toBeGreaterThan(p1.x)
    expect(x0.y).toBeGreaterThan(p1.y)
    expect(box(r.boxes, idx('p2')).y).toBeGreaterThan(box(r.boxes, idx('x2')).y)
    // Same column as before, and the other columns did not move relative to it.
    const before = org(20)
    const bi = (id: string) => before.idToIndex.get(id)!
    const dx = box(r.boxes, idx('p0')).x - box(closed.boxes, bi('p0')).x
    // The opened column is wider by one indent, so the columns after it step
    // over by exactly that much — and no further.
    const indent = stackGeometry(opts.spacingX, opts.spacingY).indent
    expect(box(r.boxes, idx('p7')).x - box(closed.boxes, bi('p7')).x).toBeCloseTo(dx + indent)
    expect(box(r.boxes, idx('p7')).y).toBe(
      box(closed.boxes, bi('p7')).y - box(closed.boxes, bi('p0')).y + box(r.boxes, idx('p0')).y,
    )
  })

  it('never overlaps two cards, across stacks, roots and plain subtrees', () => {
    const data = [] as { id: string; parentId?: string }[]
    for (let r = 0; r < 3; r++) {
      data.push({ id: `r${r}` })
      for (let m = 0; m < 3; m++) {
        data.push({ id: `r${r}m${m}`, parentId: `r${r}` })
        const team = (r * 7 + m * 5) % 17
        for (let p = 0; p < team; p++) data.push({ id: `r${r}m${m}p${p}`, parentId: `r${r}m${m}` })
        if (team > 2)
          for (let x = 0; x < 4; x++) data.push({ id: `r${r}m${m}x${x}`, parentId: `r${r}m${m}p1` })
      }
    }
    const tree = normalize(data)
    const r = stacked(tree, 2, 4)
    for (let a = 0; a < tree.count; a++) {
      for (let b = a + 1; b < tree.count; b++) {
        expect(overlap(box(r.boxes, a), box(r.boxes, b)), `${tree.indexToId[a]} / ${tree.indexToId[b]}`).toBe(
          false,
        )
      }
    }
    for (let i = 0; i < tree.count; i++) {
      const b = box(r.boxes, i)
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.y).toBeGreaterThanOrEqual(0)
      expect(b.x + b.w).toBeLessThanOrEqual(r.bounds.maxX + 1e-9)
      expect(b.y + b.h).toBeLessThanOrEqual(r.bounds.maxY + 1e-9)
    }
  })

  it('knows a node is inside a stack from its ancestors alone', () => {
    const tree = org(20, 3)
    const idx = (id: string) => tree.idToIndex.get(id)!
    expect(isInStack(tree, null, idx('p3'))).toBe(true)
    expect(isInStack(tree, null, idx('x0'))).toBe(true)
    expect(isInStack(tree, null, idx('m1'))).toBe(false)
    expect(isInStack(tree, null, idx('p3'), idx('p3'))).toBe(false)
  })
})
