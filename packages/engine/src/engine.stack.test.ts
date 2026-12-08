import { describe, expect, it, vi } from 'vitest'
import { createChartEngine } from './engine.js'
import { toWireTree } from './worker/protocol.js'
import { normalize } from './tree.js'
import { toSVG } from './render/svg.js'
import type { Frame, Renderer } from './render/renderer.js'
import { STACK_CHILD, STACK_NESTED, STACK_NONE } from './layout/stack.js'
import { TEAM_PAD } from './render/teams.js'

/** Stacked children through the whole engine: option in, frame and export out. */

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

function team() {
  const data = [{ id: 'cfo' }, { id: 'lead', parentId: 'cfo' }, { id: 'solo', parentId: 'cfo' }]
  for (let i = 0; i < 12; i++) data.push({ id: `p${i}`, parentId: 'lead' })
  for (let i = 0; i < 2; i++) data.push({ id: `x${i}`, parentId: 'p1' })
  return normalize(data)
}

function engineWith(stackColumns: number, orientation: 'tb' | 'lr' = 'tb') {
  const { renderer, last } = capturingRenderer()
  const engine = createChartEngine(renderer)
  const tree = team()
  engine.setOptions({ stackColumns, stackRows: 6, orientation })
  engine.setData(
    toWireTree(tree),
    sizesFor(tree.count),
    tree.indexToId.slice(),
    new Uint8Array(tree.count).fill(1),
  )
  engine.setViewport(2000, 2000, 1)
  return { engine, tree, last }
}

describe('stacked children in the engine', () => {
  it('stacks nothing by default — the frame carries no stack at all', () => {
    const { engine, last } = engineWith(0)
    engine.render(0)
    expect(last().stack ?? null).toBeNull()
    expect(engine.getExportData().stack ?? null).toBeNull()
  })

  it('marks column cards and nested ones, and leaves the managers alone', () => {
    const { engine, last } = engineWith(2)
    engine.render(0)
    const stack = last().stack!
    expect(stack).not.toBeNull()
    // Labels are the ids here, and they travel in pruned order with the frame.
    const kind = (id: string) => stack.kinds[last().labels.indexOf(id)]
    expect(kind('cfo')).toBe(STACK_NONE)
    expect(kind('lead')).toBe(STACK_NONE)
    expect(kind('solo')).toBe(STACK_NONE)
    expect(kind('p0')).toBe(STACK_CHILD)
    expect(kind('x0')).toBe(STACK_NESTED)
  })

  it('ignores the option on a horizontal chart', () => {
    const { engine, last } = engineWith(2, 'lr')
    engine.render(0)
    expect(last().stack ?? null).toBeNull()
  })

  it('exports a rail for each column card, reaching into the gutter', () => {
    const { engine, tree } = engineWith(2)
    const data = engine.getExportData()
    const svg = toSVG(data, { padding: 0 })
    const edgePath = /<path class="e" d="([^"]+)"/.exec(svg)![1]!
    // One subpath per connector, rails included.
    expect((edgePath.match(/M/g) ?? []).length).toBe(tree.count - 1)
    // A column card's rail ends on its leading edge, at its middle.
    const p0 = data.labels.indexOf('p0')
    const x = data.boxes[p0 * 4]!
    const y = data.boxes[p0 * 4 + 1]! + data.boxes[p0 * 4 + 3]! / 2
    const fmt = (n: number) => String(Math.round(n * 100) / 100)
    expect(edgePath).toContain(`L${fmt(x)},${fmt(y)}`)
  })

  it('culls a rail by its full extent, gutter included', () => {
    const { engine, last } = engineWith(2)
    engine.render(0)
    const frame = last()
    const p0 = frame.labels.indexOf('p0')
    const box = { x: frame.boxes[p0 * 4]!, y: frame.boxes[p0 * 4 + 1]! }
    // Pan so only the strip just left of the first column card is on screen:
    // the card itself is off, but its rail runs down that strip.
    engine.setCamera({ x: -(box.x - 10), y: -box.y, k: 1 })
    engine.setViewport(8, 30, 1)
    engine.render(1)
    const drawn = Array.from(last().edges.subarray(0, last().edgeCount))
    expect(drawn).toContain(p0)
  })
})

describe('team boxes in the engine', () => {
  it('spreads a row by twice the box padding, flags the frame and the export, and turns off again', () => {
    const { engine, last } = engineWith(0)
    engine.render(0)
    const gap = (): number => {
      // p0 and p1, neighbours in lead's row.
      const { boxes: b, labels } = last()
      const p0 = labels.indexOf('p0')
      const p1 = labels.indexOf('p1')
      return b[p1 * 4]! - (b[p0 * 4]! + b[p0 * 4 + 2]!)
    }
    const plain = gap()
    expect(last().teamBoxes).toBe(false)

    engine.setOptions({ teamBoxes: true })
    engine.render(10_000)
    expect(gap()).toBeCloseTo(plain + TEAM_PAD * 2, 6)
    expect(last().teamBoxes).toBe(true)
    expect(engine.getExportData().teamBoxes).toBe(true)

    engine.setOptions({ teamBoxes: false })
    engine.render(20_000)
    expect(gap()).toBeCloseTo(plain, 6)
  })
})
