import { describe, expect, it, vi } from 'vitest'
import { createChartEngine } from './engine.js'
import { toWireTree, wireTreeToTree } from './worker/protocol.js'
import { normalize } from './tree.js'
import { HIDDEN_DOT_PX, HIDDEN_STUB_PX } from './render/edge-geometry.js'
import { fit } from './viewport.js'
import { gridSizeFor } from './render/decimate.js'
import type { Frame, Renderer } from './render/renderer.js'
import type { NodeData } from './types.js'

function fakeRenderer(): Renderer & { frames: Frame[] } {
  const frames: Frame[] = []
  return {
    frames,
    resize: vi.fn(),
    draw: (f: Frame) => {
      // Deep-copy every buffer the engine reuses in place across frames. A
      // shallow copy of just `visible` would let two captured frames share
      // `highlight` (the engine's own `highlightBuffer`, mutated in place),
      // `boxes`, or `parent` — the first test comparing one of those across
      // renders would silently compare a buffer against itself.
      //
      // `visible` and `edges` are independent engine-owned buffers (see
      // renderer.ts's `Frame.edges` docblock) — each sliced to its OWN count,
      // not each other's, or a defect-1/defect-2 regression test would
      // silently read the wrong array's stale tail.
      frames.push({
        ...f,
        boxes: f.boxes.slice(),
        parent: f.parent.slice(),
        visible: f.visible.slice(0, f.visibleCount),
        edges: f.edges.slice(0, f.edgeCount),
        labels: f.labels.slice(),
        camera: { ...f.camera },
        highlight: f.highlight === null ? null : f.highlight.slice(),
        // Same reasoning: `revealAlpha`/`ghostBoxes`/`ghostAlpha`/`ringBox`
        // are also engine-owned buffers reused (and grown, or in `ringBox`'s
        // case fixed-size-and-reused) across frames.
        revealAlpha: f.revealAlpha === null ? null : f.revealAlpha.slice(0, f.visibleCount),
        ghostBoxes: f.ghostBoxes.slice(0, f.ghostCount * 4),
        ghostAlpha: f.ghostAlpha.slice(0, f.ghostCount),
        ringBox: f.ringBox.slice(),
      })
    },
    stats: { lastDrawCalls: { edgeStrokes: 0, nodes: 0, labels: 0 } },
    setTheme: vi.fn(),
  }
}

/**
 * Mirrors `TRANSITION_DURATION_MS` in engine.ts, which is not exported: the
 * phase lengths there are tuned by eye and have moved before, so every test
 * that has to sit at a specific point INSIDE the transition (rather than
 * comfortably past its end) says it through this one constant.
 */
const TRANSITION_MS = 390

/**
 * How far past the node's exit edge a reveal starts — the "more inside" mark's
 * own length plus its dot, in world units at `k = 1` (which is what every test
 * here renders at). See `revealOrigin` in engine.ts.
 */
const REVEAL_REACH = HIDDEN_STUB_PX + HIDDEN_DOT_PX * 2

const DATA = [{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }, { id: 'd', parentId: 'a' }]

function sizesFor(count: number, w = 100, h = 50): Float64Array {
  const s = new Float64Array(count * 2)
  for (let i = 0; i < count; i++) {
    s[i * 2] = w
    s[i * 2 + 1] = h
  }
  return s
}

function seed(renderer: Renderer) {
  const engine = createChartEngine(renderer)
  const tree = normalize(DATA)
  engine.setViewport(800, 600, 1)
  engine.setData(
    toWireTree(tree),
    sizesFor(tree.count),
    ['a', 'b', 'c', 'd'],
    new Uint8Array(tree.count).fill(1),
  )
  return { engine, tree }
}

describe('toWireTree / wireTreeToTree', () => {
  it('round-trips the structural arrays', () => {
    const tree = normalize(DATA)
    const back = wireTreeToTree(toWireTree(tree))
    expect(back.count).toBe(tree.count)
    expect(Array.from(back.parent)).toEqual(Array.from(tree.parent))
    expect(Array.from(back.childStart)).toEqual(Array.from(tree.childStart))
    expect(Array.from(back.childIndex)).toEqual(Array.from(tree.childIndex))
    expect(Array.from(back.roots)).toEqual(Array.from(tree.roots))
    expect(Array.from(back.depth)).toEqual(Array.from(tree.depth))
    expect(Array.from(back.order)).toEqual(Array.from(tree.order))
  })
})

describe('ChartEngine', () => {
  it('draws dimmed nodes faded and reports it, with their connectors left alone', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setDim(Uint32Array.of(tree.idToIndex.get('b')!))
    const drawn = engine.render()
    const slot = Array.from(drawn).indexOf(tree.idToIndex.get('b')!)
    const alpha = Array.from(drawn, (_, s) => (s === slot ? 0.35 : 1))
    const frame = renderer.frames.at(-1)!
    Array.from(frame.revealAlpha!).forEach((a, s) => expect(a).toBeCloseTo(alpha[s]!, 5))
    Array.from(engine.lastDrawnAlpha!).forEach((a, s) => expect(a).toBeCloseTo(alpha[s]!, 5))
    expect(frame.edgeAlpha).toBeNull()

    engine.setDim(null)
    engine.render()
    expect(renderer.frames.at(-1)!.revealAlpha).toBeNull()
  })

  it('lays out and draws every node when all are open', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    expect(renderer.frames.at(-1)!.visibleCount).toBe(4)
  })

  it('drops descendants of a closed node from the drawn set', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render()
    expect(renderer.frames.at(-1)!.visibleCount).toBe(3)
  })

  it('culls to the viewport instead of drawing everything', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    // Push the whole chart far off screen.
    engine.setCamera({ x: -100_000, y: -100_000, k: 1 })
    engine.render()
    expect(renderer.frames.at(-1)!.visibleCount).toBe(0)
  })

  it('returns the source indices of what it drew', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setOpen(tree.idToIndex.get('b')!, false)
    const drawn = Array.from(engine.render()).sort((p, q) => p - q)
    expect(drawn).toEqual([tree.idToIndex.get('a')!, tree.idToIndex.get('b')!, tree.idToIndex.get('d')!])
  })

  it('does not relayout on a camera change', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes.slice()
    engine.setCamera({ x: 37, y: -12, k: 2 })
    engine.render()
    expect(Array.from(engine.boxes)).toEqual(Array.from(before))
  })

  it('relayouts when the orientation changes', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes.slice()
    engine.setOptions({ orientation: 'lr' })
    engine.render()
    expect(Array.from(engine.boxes)).not.toEqual(Array.from(before))
  })

  it('picks the LOD tier from the camera zoom', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 0.1 })
    engine.render()
    expect(renderer.frames.at(-1)!.tier).toBe('block')
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    expect(renderer.frames.at(-1)!.tier).toBe('full')
  })

  it('hit-tests in world coordinates and reports the source index', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const rootIndex = tree.idToIndex.get('a')!
    // The root is centred over its children, so it is NOT guaranteed to sit at
    // the layout origin (only the leftmost node is). Read its actual box back
    // out of the pruned buffer and hit-test its centre instead of assuming a
    // fixed point.
    const pruned = Array.from(engine.visibleToSource).indexOf(rootIndex)
    // Guard the index before using it: if a regression ever dropped the root
    // from the pruned set, `pruned` would be -1 and `engine.boxes[-4]` would
    // read `undefined`, producing a confusing NaN comparison below instead of
    // a clean assertion failure here.
    expect(pruned).toBeGreaterThanOrEqual(0)
    const cx = engine.boxes[pruned * 4]! + engine.boxes[pruned * 4 + 2]! / 2
    const cy = engine.boxes[pruned * 4 + 1]! + engine.boxes[pruned * 4 + 3]! / 2
    expect(engine.hitTest(cx, cy)).toBe(rootIndex)
    expect(engine.hitTest(-500, -500)).toBe(-1)
  })

  it('hit-tests correctly even before the first render()', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    // Nothing has been laid out yet — hitTest must trigger its own relayout
    // rather than assuming render() already ran.
    expect(engine.visibleToSource.length).toBe(0)
    expect(engine.hitTest(-999_999, -999_999)).toBe(-1)
    expect(engine.visibleToSource.length).toBe(4)
  })

  it('maps highlight ids onto the drawn frame', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    const dIndex = tree.idToIndex.get('d')!
    engine.setHighlight(Uint32Array.from([dIndex]))
    engine.render()
    const frame = renderer.frames.at(-1)!
    expect(frame.highlight).not.toBeNull()
    // Assert the exact array, derived independently from visibleToSource, not
    // just "some entry is set" — index-space translation (source -> pruned)
    // is the highest-risk behaviour in this file, and a wrong-node highlight
    // would still satisfy a `.some(v => v === 1)` check.
    const expected = Array.from(engine.visibleToSource).map((src) => (src === dIndex ? 1 : 0))
    expect(Array.from(frame.highlight!)).toEqual(expected)
  })

  it('clears highlight when setHighlight(null) is called', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setHighlight(Uint32Array.from([tree.idToIndex.get('a')!]))
    engine.render()
    expect(renderer.frames.at(-1)!.highlight).not.toBeNull()
    engine.setHighlight(null)
    engine.render()
    expect(renderer.frames.at(-1)!.highlight).toBeNull()
  })

  it('reports the dragged node in pruned index space via dragIndex', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    const dIndex = tree.idToIndex.get('d')!
    engine.setDrag(dIndex)
    engine.render()
    const frame = renderer.frames.at(-1)!
    expect(frame.dragIndex).not.toBe(-1)
    expect(engine.visibleToSource[frame.dragIndex]).toBe(dIndex)
  })

  it('reports dragIndex -1 when nothing is being dragged', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    expect(renderer.frames.at(-1)!.dragIndex).toBe(-1)
  })

  it('exposes bounds reflecting the last layout', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    expect(engine.bounds.maxX).toBeGreaterThan(engine.bounds.minX)
    expect(engine.bounds.maxY).toBeGreaterThan(engine.bounds.minY)
  })

  it('mirrors the layout horizontally when rtl is set', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes.slice()
    engine.setOptions({ rtl: true })
    engine.render()
    expect(Array.from(engine.boxes)).not.toEqual(Array.from(before))
  })

  it('ignores an out-of-range setOpen index', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes
    expect(() => engine.setOpen(-1, false)).not.toThrow()
    expect(() => engine.setOpen(999, false)).not.toThrow()
    engine.render()
    expect(engine.boxes).toBe(before)
  })

  it('renders zero visible nodes before setViewport is called', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(DATA)
    engine.setData(
      toWireTree(tree),
      sizesFor(tree.count),
      ['a', 'b', 'c', 'd'],
      new Uint8Array(tree.count).fill(1),
    )
    engine.setCamera({ x: 0, y: 0, k: 1 })
    expect(() => engine.render()).not.toThrow()
    expect(renderer.frames.at(-1)!.visibleCount).toBe(0)
  })

  it('forwards viewport changes to the renderer', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    engine.setViewport(640, 480, 2)
    expect(renderer.resize).toHaveBeenCalledWith(640, 480, 2)
  })

  it('survives an empty dataset', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    engine.setViewport(800, 600, 1)
    engine.setData(toWireTree(normalize([])), new Float64Array(0), [], new Uint8Array(0))
    engine.setCamera({ x: 0, y: 0, k: 1 })
    expect(() => engine.render()).not.toThrow()
    expect(renderer.frames.at(-1)!.visibleCount).toBe(0)
  })
})

describe('blockDecimation option', () => {
  it('defaults to off: full-tier draw count is unaffected by toggling it', () => {
    const r = fakeRenderer()
    const { engine } = seed(r)
    engine.setCamera({ x: 0, y: 0, k: 1 }) // full tier (k >= 0.6)
    const before = engine.render(0).length
    engine.setOptions({ blockDecimation: 2 })
    const after = engine.render(0).length
    expect(after).toBe(before)
  })

  it('does not dirty layout (no relayout on change)', () => {
    const r = fakeRenderer()
    const { engine } = seed(r)
    engine.render(0)
    const framesBefore = r.frames.length
    engine.setOptions({ blockDecimation: 2 })
    // A pure paint-time option: the next render still works and the tree is the
    // same size (no crash, same visible count at the same camera).
    const n1 = engine.render(0).length
    engine.setOptions({ blockDecimation: 0 })
    const n2 = engine.render(0).length
    expect(n1).toBe(n2)
    expect(r.frames.length).toBeGreaterThan(framesBefore)
  })
})

// F1: setOptions/setOpen must dirty the layout only on an actual
// layout-affecting change. `layout()` always allocates a fresh `boxes`, so
// reference identity across renders is a reliable "did it relayout" probe.
describe('ChartEngine dirty tracking (F1)', () => {
  it('does not relayout when only lod changes', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes
    engine.setOptions({ lod: { text: 0.5, overlay: 0.9 } })
    engine.render()
    expect(engine.boxes).toBe(before)
  })

  it('does not relayout on a no-op orientation set', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes
    engine.setOptions({ orientation: 'tb' }) // already 'tb' — DEFAULT_OPTIONS
    engine.render()
    expect(engine.boxes).toBe(before)
  })

  it('does not relayout when setOpen sets an already-open node', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes
    engine.setOpen(tree.idToIndex.get('b')!, true) // seed() opens every node already
    engine.render()
    expect(engine.boxes).toBe(before)
  })

  it('relayouts (fresh boxes) when a layout-affecting option actually changes', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes
    engine.setOptions({ spacingX: 999 })
    engine.render()
    expect(engine.boxes).not.toBe(before)
  })

  it('relayouts (fresh boxes) when setOpen actually flips a flag', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const before = engine.boxes
    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render()
    expect(engine.boxes).not.toBe(before)
  })
})

// F2: setData/setCamera must defensive-copy every caller-owned buffer at the
// boundary. In the worker path these arrive as structured clones the engine
// already owns; in the main-thread fallback the host still owns the object,
// so aliasing it is a route for the two transports to disagree.
describe('ChartEngine caller-owned buffer aliasing (F2)', () => {
  it('does not write through into the caller-owned open array', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(DATA)
    engine.setViewport(800, 600, 1)
    const hostOpen = new Uint8Array(tree.count).fill(1)
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'b', 'c', 'd'], hostOpen)
    engine.setOpen(tree.idToIndex.get('b')!, false)
    expect(Array.from(hostOpen)).toEqual([1, 1, 1, 1])
  })

  it('does not read a later mutation of the caller-owned sizes array', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(DATA)
    engine.setViewport(800, 600, 1)
    const hostSizes = sizesFor(tree.count)
    engine.setData(toWireTree(tree), hostSizes, ['a', 'b', 'c', 'd'], new Uint8Array(tree.count).fill(1))
    engine.setCamera({ x: 0, y: 0, k: 1 })
    // Mutate the caller's buffer after handing it over, then force a relayout
    // through an unrelated call (not another setData) to prove the engine
    // never reaches back into the host's array.
    hostSizes[0] = 999
    engine.setOptions({ spacingX: 20 })
    engine.render()
    const prunedA = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('a')!)
    expect(prunedA).toBeGreaterThanOrEqual(0)
    expect(engine.boxes[prunedA * 4 + 2]).toBe(100)
  })

  it('does not write through into the caller-owned camera object', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    const cam = { x: 0, y: 0, k: 1 }
    engine.setCamera(cam)
    engine.render()
    expect(renderer.frames.at(-1)!.tier).toBe('full')
    // Mutate the host's camera object directly, without calling setCamera again.
    cam.k = 0.01
    engine.render()
    expect(renderer.frames.at(-1)!.tier).toBe('full')
  })
})

// F3: highlight/drag hold SOURCE indices, meaningless against a new dataset.
describe('ChartEngine resets highlight and drag on setData (F3)', () => {
  it('clears highlight and drag when a new dataset is loaded', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setHighlight(Uint32Array.from([tree.idToIndex.get('c')!]))
    engine.setDrag(tree.idToIndex.get('c')!)
    engine.render()
    expect(renderer.frames.at(-1)!.highlight).not.toBeNull()
    expect(renderer.frames.at(-1)!.dragIndex).not.toBe(-1)

    const NEW_DATA = [{ id: 'x' }, { id: 'y', parentId: 'x' }, { id: 'z', parentId: 'x' }]
    const newTree = normalize(NEW_DATA)
    engine.setData(
      toWireTree(newTree),
      sizesFor(newTree.count),
      ['x', 'y', 'z'],
      new Uint8Array(newTree.count).fill(1),
    )
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    const frame = renderer.frames.at(-1)!
    expect(frame.highlight).toBeNull()
    expect(frame.dragIndex).toBe(-1)
  })
})

// F4: `Bounds` has no readonly fields, so returning the module singleton
// before the first relayout lets one engine's (or a caller's) mutation
// corrupt every other engine created before or after it.
describe('ChartEngine bounds isolation (F4)', () => {
  it('does not share the initial bounds object between engines', () => {
    const a = createChartEngine(fakeRenderer())
    const b = createChartEngine(fakeRenderer())
    expect(a.bounds).not.toBe(b.bounds)
    a.bounds.maxX = 12_345
    expect(b.bounds.maxX).toBe(0)
  })
})

// Defect 1: connectors must not vanish just because one endpoint (or, at
// extreme zoom, both) is off screen. `render()` culls to the viewport before
// the renderer ever sees a node, so these three cases have to be checked at
// the culling boundary, not by inspecting pixels.
describe('ChartEngine connector culling (defect 1)', () => {
  it('already draws correctly when the PARENT is off screen and the child is visible (verifies, does not fix)', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const data = [{ id: 'a' }, { id: 'b', parentId: 'a' }]
    const tree = normalize(data)
    engine.setViewport(400, 400, 1)
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'b'], new Uint8Array(tree.count).fill(1))
    // 'a' sits at world y in [0, 50]; 'b' at world y in [98, 148] (height 50 +
    // spacingY 48, from tidy.ts's y[i] formula). camera.y = -90 puts 'a'
    // entirely above screen y 0, while 'b' lands at screen y [8, 58].
    engine.setCamera({ x: 0, y: -90, k: 1 })
    engine.render()

    const frame = renderer.frames.at(-1)!
    const aIndex = tree.idToIndex.get('a')!
    const bIndex = tree.idToIndex.get('b')!
    const aPruned = Array.from(engine.visibleToSource).indexOf(aIndex)
    const bPruned = Array.from(engine.visibleToSource).indexOf(bIndex)

    // 'b' is genuinely visible...
    expect(Array.from(frame.visible.slice(0, frame.visibleCount))).toContain(bPruned)
    // ...and its parent pointer resolves to 'a' regardless of whether 'a'
    // itself made it into any culled set — canvas2d.ts reads `parent[i]`
    // directly out of the full array, never gated on the parent's own
    // presence in `visible`. That's the whole reason this case needs no fix.
    expect(frame.parent[bPruned]).toBe(aPruned)
  })

  it('includes an off-screen CHILD in the edge set so its connector to a visible parent still draws', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const data = [{ id: 'a' }, { id: 'b', parentId: 'a' }]
    const tree = normalize(data)
    // 'a' sits at world y [0, 50]; 'b' at world y [98, 148] (height 50 +
    // spacingY 48). The connector's own bounding box (this test's whole
    // point) is the rectangle spanned by 'a's exit point (its bottom-centre,
    // y=50) and 'b's entry point (its top-centre, y=98) — i.e. y in
    // [50, 98]. A viewport of height 60 (world y [0, 60]) makes 'a' fully
    // visible while 'b' stays entirely below it, AND genuinely overlaps that
    // connector box (50 < 60): unlike a shorter viewport that stops short of
    // y=50, this one actually clips the connector's near end, so drawing it
    // is a real requirement, not just a defensive over-inclusion.
    engine.setViewport(1000, 60, 1)
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'b'], new Uint8Array(tree.count).fill(1))
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()

    const frame = renderer.frames.at(-1)!
    const bIndex = tree.idToIndex.get('b')!
    const bPruned = Array.from(engine.visibleToSource).indexOf(bIndex)
    expect(bPruned).toBeGreaterThanOrEqual(0)

    // 'b' must not be drawn as a node (it is not genuinely on screen)...
    expect(Array.from(frame.visible.slice(0, frame.visibleCount))).not.toContain(bPruned)
    // ...but it must still be present in the edge set, or its connector to
    // the visible 'a' never gets a chance to render at all.
    expect(Array.from(frame.edges.slice(0, frame.edgeCount))).toContain(bPruned)
  })

  it('includes a child whose connector crosses the viewport even though BOTH endpoints are off screen', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const data = [{ id: 'a' }, { id: 'b', parentId: 'a' }]
    const tree = normalize(data)
    // 'a' bottoms out at world y 50; 'b' starts at world y 98 — a 48-unit gap
    // (exactly spacingY). A 20-unit-tall viewport at world y [60, 80] sits
    // entirely inside that gap: neither box overlaps it, yet the connector's
    // horizontal crossbar (at the midpoint between 50 and 98) passes right
    // through screen space. This is only reachable at extreme zoom / a tiny
    // gap-sized viewport, which is exactly the scenario the bug report describes.
    engine.setViewport(1000, 20, 1)
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'b'], new Uint8Array(tree.count).fill(1))
    engine.setCamera({ x: 0, y: -60, k: 1 })
    engine.render()

    const frame = renderer.frames.at(-1)!
    const bIndex = tree.idToIndex.get('b')!
    const bPruned = Array.from(engine.visibleToSource).indexOf(bIndex)
    expect(bPruned).toBeGreaterThanOrEqual(0)

    // Neither node is genuinely visible...
    expect(frame.visibleCount).toBe(0)
    // ...but 'b' is still in the edge set, so its connector — which is what
    // actually crosses the viewport here — still gets drawn.
    expect(Array.from(frame.edges.slice(0, frame.edgeCount))).toContain(bPruned)
  })

  it('does not widen the edge set for a node whose connector is nowhere near the viewport', () => {
    const renderer = fakeRenderer()
    const { engine } = seed(renderer)
    // Push the whole chart far off screen, same as the existing "culls to
    // the viewport instead of drawing everything" test — but here asserting
    // on edgeCount too, since that's the number a margin bug would inflate.
    engine.setCamera({ x: -100_000, y: -100_000, k: 1 })
    engine.render()
    const frame = renderer.frames.at(-1)!
    expect(frame.visibleCount).toBe(0)
    expect(frame.edgeCount).toBe(0)
  })
})

// Defect 2: the growth-axis-only `cullMargin` widening leaves a hole on the
// CROSS axis. A direct parent/child pair can be separated on the cross axis
// by an entire sibling subtree's width — unbounded, unlike the growth-axis
// gap (which is bounded by one level of node-extent + spacing). Constructing
// this requires a genuinely asymmetric tree: a root with one narrow leaf
// child and one very wide leaf child. `tidy.ts`'s `prelim[parent]` formula
// centres the parent over the MIDPOINT of its first and last child, so a
// huge width imbalance between the two children pushes the parent's centre
// far from the narrow child while leaving it close to the wide one — exactly
// reproducing "parent centred at x = -3000, child at x = +3000" from a real
// layout, not a hand-picked coordinate.
describe('ChartEngine connector culling — cross-axis gap (defect 2)', () => {
  function buildAsymmetricTree(orientation: 'tb' | 'lr'): {
    tree: ReturnType<typeof normalize>
    sizes: Float64Array
  } {
    const data = [{ id: 'a' }, { id: 'thin', parentId: 'a' }, { id: 'wide', parentId: 'a' }]
    const tree = normalize(data)
    const sizes = new Float64Array(tree.count * 2)
    const set = (id: string, w: number, h: number) => {
      const idx = tree.idToIndex.get(id)!
      sizes[idx * 2] = w
      sizes[idx * 2 + 1] = h
    }
    // tb: cross axis is x (canonical width) — vary w.
    // lr: cross axis is y (canonical width, pre-transpose, is the real h) — vary h.
    if (orientation === 'tb') {
      set('a', 100, 50)
      set('thin', 100, 50)
      set('wide', 6000, 50)
    } else {
      set('a', 50, 100)
      set('thin', 50, 100)
      set('wide', 50, 6000)
    }
    return { tree, sizes }
  }

  /**
   * Lays out the asymmetric tree, then positions a tiny viewport squarely in
   * the cross-axis gap between 'a' and 'thin' — overlapping neither node's
   * box, but inside the rectangle the elbow between them actually occupies —
   * and renders. Returns the resulting frame and 'thin's pruned index so each
   * `it` block only has to state its own assertion.
   */
  function renderInTheGap(orientation: 'tb' | 'lr') {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const { tree, sizes } = buildAsymmetricTree(orientation)
    engine.setOptions({ orientation })
    engine.setViewport(1, 1, 1) // any positive size — just enough to force a relayout
    engine.setData(toWireTree(tree), sizes, ['a', 'thin', 'wide'], new Uint8Array(tree.count).fill(1))
    engine.render()

    const aPruned = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('a')!)
    const thinPruned = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('thin')!)
    expect(aPruned).toBeGreaterThanOrEqual(0)
    expect(thinPruned).toBeGreaterThanOrEqual(0)

    const boxOf = (p: number) => ({
      x: engine.boxes[p * 4]!,
      y: engine.boxes[p * 4 + 1]!,
      w: engine.boxes[p * 4 + 2]!,
      h: engine.boxes[p * 4 + 3]!,
    })
    const aBox = boxOf(aPruned)
    const thinBox = boxOf(thinPruned)

    let rect: { minX: number; maxX: number; minY: number; maxY: number }
    if (orientation === 'tb') {
      // Cross axis: x. Growth axis: y (elbow crossbar sits between a's bottom
      // and thin's top).
      expect(Math.abs(aBox.x - thinBox.x)).toBeGreaterThan(1000)
      const thinRight = thinBox.x + thinBox.w
      const lo = Math.min(thinRight, aBox.x)
      const hi = Math.max(thinRight, aBox.x)
      expect(hi - lo).toBeGreaterThan(10) // real room to plant a viewport in
      const gapMin = lo + (hi - lo) / 2 - 5
      const bandLo = Math.min(aBox.y + aBox.h, thinBox.y)
      const bandHi = Math.max(aBox.y + aBox.h, thinBox.y)
      expect(bandHi - bandLo).toBeGreaterThan(4)
      rect = { minX: gapMin, maxX: gapMin + 10, minY: bandLo + 1, maxY: bandHi - 1 }
    } else {
      // Cross axis: y. Growth axis: x.
      expect(Math.abs(aBox.y - thinBox.y)).toBeGreaterThan(1000)
      const thinBottom = thinBox.y + thinBox.h
      const lo = Math.min(thinBottom, aBox.y)
      const hi = Math.max(thinBottom, aBox.y)
      expect(hi - lo).toBeGreaterThan(10)
      const gapMin = lo + (hi - lo) / 2 - 5
      const bandLo = Math.min(aBox.x + aBox.w, thinBox.x)
      const bandHi = Math.max(aBox.x + aBox.w, thinBox.x)
      expect(bandHi - bandLo).toBeGreaterThan(4)
      rect = { minX: bandLo + 1, maxX: bandHi - 1, minY: gapMin, maxY: gapMin + 10 }
    }

    engine.setViewport(rect.maxX - rect.minX, rect.maxY - rect.minY, 1)
    engine.setCamera({ x: -rect.minX, y: -rect.minY, k: 1 })
    engine.render()

    const frame = renderer.frames.at(-1)!
    // Neither endpoint is genuinely on screen: this is the "both off screen"
    // case, not the already-fixed one-endpoint case.
    expect(frame.visibleCount).toBe(0)
    return { frame, thinPruned }
  }

  it('draws the connector when it crosses the viewport but both endpoints are off screen (tb)', () => {
    const { frame, thinPruned } = renderInTheGap('tb')
    expect(Array.from(frame.edges.slice(0, frame.edgeCount))).toContain(thinPruned)
  })

  it('draws the connector when it crosses the viewport but both endpoints are off screen (lr)', () => {
    const { frame, thinPruned } = renderInTheGap('lr')
    expect(Array.from(frame.edges.slice(0, frame.edgeCount))).toContain(thinPruned)
  })
})

// The 50k budget: connector culling must cost what's near the viewport, not
// what's in the whole tree. A margin-widened node query already satisfied
// this for the growth axis; the edge-index fix must not regress it.
describe('ChartEngine 50k budget — drawn edge count stays bounded (defect 2 follow-up)', () => {
  /** Branching-factor-8 tree of exactly `count` nodes (root included). Mirrors
   * engine.bench.test.ts's `buildTree`. */
  function buildBranchingTree(count: number): NodeData[] {
    const data: NodeData[] = [{ id: 'root' }]
    let frontier = ['root']
    while (data.length < count) {
      const next: string[] = []
      for (const parentId of frontier) {
        for (let i = 0; i < 8 && data.length < count; i++) {
          const id = `${parentId}.${i}`
          data.push({ id, parentId })
          next.push(id)
        }
      }
      frontier = next
    }
    return data
  }

  function edgeCountFor(count: number): number {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(buildBranchingTree(count))
    const sizes = new Float64Array(tree.count * 2)
    for (let i = 0; i < tree.count; i++) {
      sizes[i * 2] = 160
      sizes[i * 2 + 1] = 48
    }
    const labels: string[] = Array.from({ length: tree.count }, () => '')
    engine.setViewport(1600, 900, 1)
    engine.setData(toWireTree(tree), sizes, labels, new Uint8Array(tree.count).fill(1))
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render()
    return renderer.frames.at(-1)!.edgeCount
  }

  it('keeps the drawn edge count bounded as total node count grows from 5,000 to 50,000', () => {
    const small = edgeCountFor(5_000)
    const large = edgeCountFor(50_000)
    // A 1600x900 viewport at k=1 can never have anywhere near this many
    // connectors genuinely crossing it, regardless of how many more nodes
    // exist off screen — that's the whole point of the index.
    expect(small).toBeLessThan(2_000)
    expect(large).toBeLessThan(2_000)
  })
})

// Expand/collapse layout transition. `DATA` is a -> b -> c, a -> d, so
// toggling 'b' closed hides exactly one node ('c') and toggling it back open
// reveals exactly one. `render(now)` is always called with an explicit `now`
// here so progress is fully deterministic — no reliance on wall-clock time.
describe('ChartEngine expand/collapse transition', () => {
  it('does not start a transition when animation is disabled (default)', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)
    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)
    expect(engine.transitioning).toBe(false)
    expect(renderer.frames.at(-1)!.ghostCount).toBe(0)
  })

  it('progress 0 reproduces the pre-toggle layout exactly for every surviving node', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setOpen(tree.idToIndex.get('b')!, false) // start closed: 'c' hidden
    engine.render(1000)

    const beforeBySource = new Map<number, [number, number, number, number]>()
    for (let i = 0; i < engine.visibleToSource.length; i++) {
      const src = engine.visibleToSource[i]!
      beforeBySource.set(src, [
        engine.boxes[i * 4]!,
        engine.boxes[i * 4 + 1]!,
        engine.boxes[i * 4 + 2]!,
        engine.boxes[i * 4 + 3]!,
      ])
    }

    engine.setOpen(tree.idToIndex.get('b')!, true) // reveal 'c'
    engine.render(1000) // same instant: progress must be exactly 0
    expect(engine.transitioning).toBe(true)
    const frame = renderer.frames.at(-1)!

    let checked = 0
    for (let i = 0; i < engine.visibleToSource.length; i++) {
      const src = engine.visibleToSource[i]!
      const before = beforeBySource.get(src)
      if (before === undefined) continue // 'c': newly revealed, nothing to compare
      expect(frame.boxes[i * 4]).toBeCloseTo(before[0], 10)
      expect(frame.boxes[i * 4 + 1]).toBeCloseTo(before[1], 10)
      expect(frame.boxes[i * 4 + 2]).toBeCloseTo(before[2], 10)
      expect(frame.boxes[i * 4 + 3]).toBeCloseTo(before[3], 10)
      checked++
    }
    expect(checked).toBe(3) // a, b, d — everything except the newly-revealed 'c'
  })

  it('progress 1 reproduces the new layout exactly (same array, not just equal values)', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)
    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)
    expect(engine.transitioning).toBe(true)

    engine.render(1000 + TRANSITION_MS) // exactly the total duration (two staged phases): progress 1
    expect(engine.transitioning).toBe(false)
    const frame = renderer.frames.at(-1)!
    expect(Array.from(frame.boxes)).toEqual(Array.from(engine.boxes))
    expect(frame.ghostCount).toBe(0)
  })

  it('keeps a removed node drawn as a fading ghost during the transition, and drops it once done', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000) // all open

    engine.setOpen(tree.idToIndex.get('b')!, false) // removes 'c'
    engine.render(1000) // t=0
    const mid = renderer.frames.at(-1)!
    expect(mid.ghostCount).toBe(1)
    expect(mid.ghostAlpha[0]).toBeCloseTo(1, 5) // just started fading: still ~opaque
    // 'c' truly is gone from the authoritative pruned set, even though it's
    // still being drawn as a ghost.
    expect(Array.from(engine.visibleToSource)).not.toContain(tree.idToIndex.get('c')!)

    engine.render(1450) // past the total duration
    const done = renderer.frames.at(-1)!
    expect(done.ghostCount).toBe(0)
  })

  it('fades a ghost to near-zero alpha well before the midpoint of the collapse, not lingering as a blank box', () => {
    // The owner's complaint: a collapsed subtree's ghosts read as trailing
    // white boxes rather than dissolving away. The fix front-loads the fade
    // into its own window (see engine.ts's `GHOST_FADE_FRACTION`), well
    // inside phase 1 and well before the transition's own midpoint.
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000) // all open

    engine.setOpen(tree.idToIndex.get('b')!, false) // removes 'c'
    engine.render(1000) // t=0: just started, still ~opaque (asserted elsewhere)

    // `TRANSITION_MS` is the transition's total duration — the same constant
    // the sibling ghost test above works from. The midpoint is half of it.
    engine.render(1000 + TRANSITION_MS / 2)
    const atMidpoint = renderer.frames.at(-1)!
    expect(atMidpoint.ghostCount).toBe(1)
    expect(atMidpoint.ghostAlpha[0]).toBeLessThan(0.05) // already gone well before the midpoint

    // And even at 80ms — under a fifth of the way through the whole
    // transition — it's already faded well past halfway, not merely
    // starting to trend down: front-loaded, not lingering.
    engine.render(1000 + 80)
    const early = renderer.frames.at(-1)!
    expect(early.ghostCount).toBe(1)
    expect(early.ghostAlpha[0]).toBeLessThan(0.3)
  })

  it("carries a node caught mid-COLLAPSE at the box it was drawn at, not at its parent's box", () => {
    // Expand interrupting a collapse — the owner's fast clicking, and the one
    // that took the longest to find. `render()` shrinks a ghost toward a
    // POINT on its parent (the tip of the "more inside" mark), but the "where
    // is everything right now" pass recomputed it toward the parent's whole
    // BOX. Late in a collapse those two are as far apart as a card is big: the
    // ghost was recorded at the parent's full-size box, and the expand landing
    // on it started every child there — a card on top of the parent, at full
    // size, flying down to its row. On a real page that was 240 frames out of
    // ten fast toggles, all three children stacked exactly on the parent.
    const FAN: NodeData[] = [
      { id: 'a' },
      { id: 'b1', parentId: 'a' },
      { id: 'b2', parentId: 'a' },
      { id: 'b3', parentId: 'a' },
    ]
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(FAN)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setData(
      toWireTree(tree),
      sizesFor(tree.count),
      ['a', 'b1', 'b2', 'b3'],
      new Uint8Array(tree.count).fill(1),
    )
    engine.render(1000)

    const aIdx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('a')!)
    const aBox = {
      x: engine.boxes[aIdx * 4]!,
      y: engine.boxes[aIdx * 4 + 1]!,
      w: engine.boxes[aIdx * 4 + 2]!,
      h: engine.boxes[aIdx * 4 + 3]!,
    }

    engine.setOpen(tree.idToIndex.get('a')!, false)
    engine.render(2000)
    // Late in the collapse: the ghosts have nearly finished shrinking into
    // the tip, so they are small and nowhere near the parent's own box.
    engine.render(2000 + TRANSITION_MS * 0.9)
    const ghostWidth = renderer.frames.at(-1)!.ghostBoxes[2]!
    expect(ghostWidth).toBeLessThan(aBox.w * 0.4)

    // The interrupting expand, at that same instant.
    engine.setOpen(tree.idToIndex.get('a')!, true)
    engine.render(2000 + TRANSITION_MS * 0.9)
    const frame = renderer.frames.at(-1)!
    for (const id of ['b1', 'b2', 'b3']) {
      const idx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get(id)!)
      expect(idx).toBeGreaterThanOrEqual(0)
      const box = { x: frame.boxes[idx * 4]!, y: frame.boxes[idx * 4 + 1]!, w: frame.boxes[idx * 4 + 2]! }
      // Where it was: small, below the parent. NOT the parent's box.
      expect(box.w).toBeCloseTo(ghostWidth, 0)
      expect(box.y).toBeGreaterThan(aBox.y + aBox.h)
    }
  })

  it('carries a node caught mid-reveal at the size it was drawn, not at its finished size', () => {
    // Interrupting an expand: the children are halfway out of the parent,
    // still small, when a second toggle lands. What the new transition
    // inherits has to be where they VISIBLY are — anything else is a jump,
    // and this one jumped them to full size in their finished positions
    // before setting off again, which is what the owner was catching on a
    // fast second click.
    const FAN: NodeData[] = [
      { id: 'a' },
      { id: 'b1', parentId: 'a' },
      { id: 'b2', parentId: 'a' },
      { id: 'b3', parentId: 'a' },
    ]
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(FAN)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    const open = new Uint8Array(tree.count).fill(0)
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'b1', 'b2', 'b3'], open)
    engine.render(1000)

    engine.setOpen(tree.idToIndex.get('a')!, true)
    engine.render(2000)
    // Well into the reveal, but not finished: 'b1' is still on its way down.
    engine.render(2000 + TRANSITION_MS * 0.75)
    const b1Idx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('b1')!)
    const midY = renderer.frames.at(-1)!.boxes[b1Idx * 4 + 1]!
    const finalY = engine.boxes[b1Idx * 4 + 1]!
    expect(midY).toBeLessThan(finalY - 1) // genuinely still travelling

    // The interrupting toggle. 'b1' leaves the tree, so it carries on as a
    // ghost — and the ghost has to start at the size it was just drawn at.
    engine.setOpen(tree.idToIndex.get('a')!, false)
    engine.render(2000 + TRANSITION_MS * 0.75)
    const frame = renderer.frames.at(-1)!
    expect(frame.ghostCount).toBeGreaterThan(0)

    let highest = Infinity
    for (let g = 0; g < frame.ghostCount; g++) highest = Math.min(highest, frame.ghostBoxes[g * 4 + 1]!)
    // Within a hair of where it was, and nowhere near the jump to its
    // finished row that recomputing it used to produce.
    expect(highest).toBeCloseTo(midY, 1)
    expect(highest).toBeLessThan(finalY - 1)
  })

  it("grows a grandchild out of its OWN parent's exit point, not the toggled node's", () => {
    // Expanding 'a' reveals 'p' AND 'q' in one transition, because 'p' was
    // left open when it went out of view — the ordinary case, since open
    // state is remembered. Neither has a prior position, and the anchor rule
    // used to walk UP past 'p' to the nearest node that had one, which is
    // 'a': so 'q' grew out of 'a's bottom edge, a whole row above where it
    // belongs, while its own parent grew somewhere else entirely. The owner
    // watching a branch open: "they can even come out from higher up."
    //
    // 'q' has to grow out of 'p', at whatever point 'p' has reached — 'p' is
    // itself still on its way out of 'a' at that instant, and `applyTween`
    // resolves an anchor before whatever hangs off it, so a live box for it
    // always exists.
    const CHAIN: NodeData[] = [{ id: 'a' }, { id: 'p', parentId: 'a' }, { id: 'q', parentId: 'p' }]
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(CHAIN)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    const open = new Uint8Array(tree.count).fill(1)
    open[tree.idToIndex.get('a')!] = 0 // 'a' shut: neither 'p' nor 'q' is on screen
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'p', 'q'], open)
    engine.render(1000)

    const drawn = (id: string) => {
      const idx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get(id)!)
      expect(idx).toBeGreaterThanOrEqual(0)
      const frame = renderer.frames.at(-1)!
      return { y: frame.boxes[idx * 4 + 1]!, h: frame.boxes[idx * 4 + 3]! }
    }
    const settled = (id: string) => {
      const idx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get(id)!)
      return { y: engine.boxes[idx * 4 + 1]!, h: engine.boxes[idx * 4 + 3]! }
    }

    engine.setOpen(tree.idToIndex.get('a')!, true) // reveals 'p' and 'q' together
    engine.render(2000)
    engine.render(2000 + TRANSITION_MS * 0.7) // partway into the reveal phase

    const a = drawn('a')
    const pLive = drawn('p')
    const q = drawn('q')

    // Both ride the same reveal curve, and a reveal grows out of a POINT, so
    // how far along it is reads straight off 'p': its height runs 0 ->
    // settled by exactly that fraction. That makes the expected position of
    // 'q' an equation, and the two rules answer it differently.
    const progress = pLive.h / settled('p').h
    expect(progress).toBeGreaterThan(0.1)
    expect(progress).toBeLessThan(0.9)
    // 'p' is itself arriving, so it has no meaningful current position to
    // offer: the point 'q' grows out of is where 'p's mark WILL be, not where
    // its part-grown box is this instant. See `anchorBoxFor`.
    const qSettledTop = settled('q').y
    const pSettled = settled('p')
    const pOrigin = pSettled.y + pSettled.h + REVEAL_REACH
    const aOrigin = a.y + a.h + REVEAL_REACH
    const fromOwnParent = pOrigin + (qSettledTop - pOrigin) * progress
    const fromToggledNode = aOrigin + (qSettledTop - aOrigin) * progress

    expect(q.y).toBeCloseTo(fromOwnParent, 6)
    // Not a distinction without a difference: a visible distance apart, which
    // is the gap the owner was seeing.
    expect(Math.abs(fromOwnParent - fromToggledNode)).toBeGreaterThan(10)
  })

  it("grows a revealed child from the PARENT's exit edge (bottom-centre for tb), not its box origin/centre", () => {
    // The owner's ask for task 2: children should visibly drop out of the
    // bottom of the parent node, not balloon out of its middle. Single
    // child, single parent, single root — nothing here recentres 'p' itself
    // (unlike the LIVE-vs-STALE test above, which deliberately needs that),
    // isolating just the growth-start POINT this test cares about.
    const SIMPLE: NodeData[] = [{ id: 'a' }, { id: 'q', parentId: 'a' }]
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(SIMPLE)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    const open = new Uint8Array(tree.count).fill(0) // 'a' starts collapsed
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'q'], open)
    engine.render(1000)

    const aIdx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('a')!)
    const aBox = {
      x: engine.boxes[aIdx * 4]!,
      y: engine.boxes[aIdx * 4 + 1]!,
      w: engine.boxes[aIdx * 4 + 2]!,
      h: engine.boxes[aIdx * 4 + 3]!,
    }

    engine.setOpen(tree.idToIndex.get('a')!, true)
    engine.render(2000) // t=0 of the transition: 'q' is at its growth-start point exactly
    const frame = renderer.frames.at(-1)!
    const qIdx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('q')!)
    const qStart = { x: frame.boxes[qIdx * 4]!, y: frame.boxes[qIdx * 4 + 1]! }

    // A POINT, at the horizontal centre of 'a' and just past the tip of the
    // mark hanging off its bottom edge — so the child scales up out of that
    // tip, outwards in both directions and downwards, which is the owner's
    // ask in their own words. Its centre travels from the tip to its own
    // settled centre, which is what `lerpBox` from a zero-size box does.
    expect(qStart.x).toBeCloseTo(aBox.x + aBox.w / 2, 6)
    expect(qStart.y).toBeCloseTo(aBox.y + aBox.h + REVEAL_REACH, 6)
    expect(frame.boxes[qIdx * 4 + 2]).toBeCloseTo(0, 6)
    expect(frame.boxes[qIdx * 4 + 3]).toBeCloseTo(0, 6)
  })

  it("shrinks a collapsing ghost back into the PARENT's exit edge, not its box origin/centre", () => {
    const SIMPLE: NodeData[] = [{ id: 'a' }, { id: 'q', parentId: 'a' }]
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(SIMPLE)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'q'], new Uint8Array(tree.count).fill(1))
    engine.render(1000) // 'q' visible

    engine.setOpen(tree.idToIndex.get('a')!, false) // collapse: 'q' becomes a ghost
    engine.render(1000)
    const aIdx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('a')!)
    const aBoxNow = {
      x: engine.boxes[aIdx * 4]!,
      y: engine.boxes[aIdx * 4 + 1]!,
      w: engine.boxes[aIdx * 4 + 2]!,
      h: engine.boxes[aIdx * 4 + 3]!,
    }

    // Right at the end of the transition (but still just inside it): the
    // ghost has nearly finished shrinking into its target, so its drawn box
    // should sit almost exactly on it — the tip of 'a's mark.
    engine.render(1000 + TRANSITION_MS - 1)
    const frame = renderer.frames.at(-1)!
    expect(frame.ghostCount).toBe(1)
    expect(frame.ghostBoxes[0]).toBeCloseTo(aBoxNow.x + aBoxNow.w / 2, 1)
    expect(frame.ghostBoxes[1]).toBeCloseTo(aBoxNow.y + aBoxNow.h + REVEAL_REACH, 1)
  })

  it("grows a revealed child from the parent's TRAILING edge under lr orientation, not its bottom edge", () => {
    // Same scenario as the tb growth-point test above, but `orientation:
    // 'lr'`: the growth axis is now x, so the equivalent of "bottom edge" is
    // the parent's RIGHT (trailing) edge, vertical centre — see
    // engine.ts's `exitPointXY`'s `horizontal` branch, which mirrors
    // canvas2d.ts's own connector-exit formula for `lr`/`rl`.
    const SIMPLE: NodeData[] = [{ id: 'a' }, { id: 'q', parentId: 'a' }]
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize(SIMPLE)
    engine.setAnimate(true)
    engine.setOptions({ orientation: 'lr' })
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    const open = new Uint8Array(tree.count).fill(0)
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'q'], open)
    engine.render(1000)

    const aIdx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('a')!)
    const aBox = {
      x: engine.boxes[aIdx * 4]!,
      y: engine.boxes[aIdx * 4 + 1]!,
      w: engine.boxes[aIdx * 4 + 2]!,
      h: engine.boxes[aIdx * 4 + 3]!,
    }

    engine.setOpen(tree.idToIndex.get('a')!, true)
    engine.render(2000)
    const frame = renderer.frames.at(-1)!
    const qIdx = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('q')!)

    expect(frame.boxes[qIdx * 4]).toBeCloseTo(aBox.x + aBox.w + REVEAL_REACH, 6) // past the mark
    expect(frame.boxes[qIdx * 4 + 1]).toBeCloseTo(aBox.y + aBox.h / 2, 6) // vertical centre
    expect(frame.boxes[qIdx * 4 + 2]).toBeCloseTo(0, 6)
    expect(frame.boxes[qIdx * 4 + 3]).toBeCloseTo(0, 6)
  })

  it.each(['bt', 'rl'] as const)(
    'grows a revealed child out of the side its branch opens on (%s)',
    (orientation) => {
      const renderer = fakeRenderer()
      const engine = createChartEngine(renderer)
      const tree = normalize([{ id: 'a' }, { id: 'q', parentId: 'a' }])
      engine.setAnimate(true)
      engine.setOptions({ orientation })
      engine.setViewport(800, 600, 1)
      engine.setCamera({ x: 0, y: 0, k: 1 })
      engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'q'], new Uint8Array(tree.count))
      engine.render(1000)
      const [x, y, w, h] = Array.from(engine.boxes.subarray(0, 4)) as [number, number, number, number]
      expect(renderer.frames.at(-1)!.reversed).toBe(true)
      expect(engine.getExportData().reversed).toBe(true)

      engine.setOpen(tree.idToIndex.get('a')!, true)
      engine.render(2000)
      const boxes = renderer.frames.at(-1)!.boxes
      const q = Array.from(engine.visibleToSource).indexOf(tree.idToIndex.get('q')!)
      expect(boxes[q * 4]).toBeCloseTo(orientation === 'rl' ? x - REVEAL_REACH : x + w / 2, 6)
      expect(boxes[q * 4 + 1]).toBeCloseTo(orientation === 'rl' ? y + h / 2 : y - REVEAL_REACH, 6)
    },
  )

  it('a second toggle mid-transition retargets from the current position instead of snapping', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)

    const bIndex = tree.idToIndex.get('b')!
    engine.setOpen(bIndex, false) // transition 1 starts at t=1000
    engine.render(1000)

    engine.render(1225) // halfway through transition 1's total duration (progress 0.5)
    const halfway = renderer.frames.at(-1)!
    const bPrunedHalfway = Array.from(engine.visibleToSource).indexOf(bIndex)
    expect(bPrunedHalfway).toBeGreaterThanOrEqual(0)
    const midX = halfway.boxes[bPrunedHalfway * 4]!
    const midY = halfway.boxes[bPrunedHalfway * 4 + 1]!

    // Interrupt with a second toggle at the SAME instant.
    engine.setOpen(bIndex, true)
    engine.render(1225)
    const retargeted = renderer.frames.at(-1)!
    const bPrunedNow = Array.from(engine.visibleToSource).indexOf(bIndex)
    expect(bPrunedNow).toBeGreaterThanOrEqual(0)
    // Must continue from wherever it visually was a moment ago, not jump to
    // either endpoint of the transition it just interrupted.
    expect(retargeted.boxes[bPrunedNow * 4]).toBeCloseTo(midX, 6)
    expect(retargeted.boxes[bPrunedNow * 4 + 1]).toBeCloseTo(midY, 6)
  })

  it('hit-tests against the final layout throughout a transition, never the interpolated one', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)

    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)
    expect(engine.transitioning).toBe(true)

    const dIndex = tree.idToIndex.get('d')!
    const dPruned = Array.from(engine.visibleToSource).indexOf(dIndex)
    const cx = engine.boxes[dPruned * 4]! + engine.boxes[dPruned * 4 + 2]! / 2
    const cy = engine.boxes[dPruned * 4 + 1]! + engine.boxes[dPruned * 4 + 3]! / 2
    expect(engine.hitTest(cx, cy)).toBe(dIndex)
  })

  it('disabling animation mid-transition snaps immediately to the final layout', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)
    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)
    expect(engine.transitioning).toBe(true)

    engine.setAnimate(false)
    expect(engine.transitioning).toBe(false)
    engine.render(1010)
    const frame = renderer.frames.at(-1)!
    expect(frame.ghostCount).toBe(0)
    expect(Array.from(frame.boxes)).toEqual(Array.from(engine.boxes))
  })

  it('drops an in-flight transition immediately when the dataset is replaced', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)
    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)
    expect(engine.transitioning).toBe(true)

    const newTree = normalize([{ id: 'x' }, { id: 'y', parentId: 'x' }])
    engine.setData(
      toWireTree(newTree),
      sizesFor(newTree.count),
      ['x', 'y'],
      new Uint8Array(newTree.count).fill(1),
    )
    expect(engine.transitioning).toBe(false)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1010)
    expect(renderer.frames.at(-1)!.ghostCount).toBe(0)
  })

  it('fades in a newly revealed node and clears the reveal-alpha override once settled', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setOpen(tree.idToIndex.get('b')!, false) // start closed
    engine.render(1000)

    engine.setOpen(tree.idToIndex.get('b')!, true) // reveal 'c'
    engine.render(1000) // t=0
    const cIndex = tree.idToIndex.get('c')!
    const frame0 = renderer.frames.at(-1)!
    const cPruned = Array.from(engine.visibleToSource).indexOf(cIndex)
    const slot = Array.from(frame0.visible.slice(0, frame0.visibleCount)).indexOf(cPruned)
    expect(slot).toBeGreaterThanOrEqual(0)
    expect(frame0.revealAlpha).not.toBeNull()
    expect(frame0.revealAlpha![slot]).toBeCloseTo(0, 5)

    engine.render(1450) // done
    expect(renderer.frames.at(-1)!.revealAlpha).toBeNull()
  })

  it('renderBoxes aliases boxes when idle and diverges from it mid-transition', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setOpen(tree.idToIndex.get('b')!, false) // start closed: 'c' hidden
    engine.render(1000)
    // Idle: the exact same array, not merely equal contents — zero extra
    // cost outside a transition.
    expect(engine.transitioning).toBe(false)
    expect(engine.renderBoxes).toBe(engine.boxes)

    engine.setOpen(tree.idToIndex.get('b')!, true) // reveal 'c': siblings must reflow to make room
    engine.render(1000) // t=0 of the transition
    expect(engine.transitioning).toBe(true)
    // Mid-transition it's a genuinely different array...
    expect(engine.renderBoxes).not.toBe(engine.boxes)
    // ...and at least one surviving node's CURRENT (renderBoxes) position
    // really does differ from where `boxes` says it will settle — not just
    // a different array with coincidentally identical contents.
    let anyDiffers = false
    for (let i = 0; i < engine.visibleToSource.length && !anyDiffers; i++) {
      const o = i * 4
      anyDiffers =
        engine.renderBoxes[o] !== engine.boxes[o] ||
        engine.renderBoxes[o + 1] !== engine.boxes[o + 1] ||
        engine.renderBoxes[o + 2] !== engine.boxes[o + 2] ||
        engine.renderBoxes[o + 3] !== engine.boxes[o + 3]
    }
    expect(anyDiffers).toBe(true)

    engine.render(1450) // past the total duration: transition ends
    expect(engine.transitioning).toBe(false)
    expect(engine.renderBoxes).toBe(engine.boxes)
  })

  it('hit-testing keeps resolving against the final layout while renderBoxes has already diverged', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)

    engine.setOpen(tree.idToIndex.get('b')!, true)
    engine.render(1000) // t=0: renderBoxes has already diverged from boxes (see test above)
    expect(engine.transitioning).toBe(true)
    expect(engine.renderBoxes).not.toBe(engine.boxes)

    const dIndex = tree.idToIndex.get('d')!
    const dPruned = Array.from(engine.visibleToSource).indexOf(dIndex)
    const cx = engine.boxes[dPruned * 4]! + engine.boxes[dPruned * 4 + 2]! / 2
    const cy = engine.boxes[dPruned * 4 + 1]! + engine.boxes[dPruned * 4 + 3]! / 2
    // Hit-testing at 'd's FINAL centre still resolves to 'd', even though
    // renderBoxes (and the canvas) may currently be drawing it somewhere else.
    expect(engine.hitTest(cx, cy)).toBe(dIndex)
  })

  it('lastDrawnBoxes is null while idle and mirrors renderBoxes for exactly the nodes render() just returned', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setViewport(800, 600, 1)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)
    expect(engine.transitioning).toBe(false)
    expect(engine.lastDrawnBoxes).toBeNull()

    engine.setOpen(tree.idToIndex.get('b')!, false)
    const drawn = engine.render(1000) // t=0
    expect(engine.transitioning).toBe(true)
    const lastDrawnBoxes = engine.lastDrawnBoxes
    expect(lastDrawnBoxes).not.toBeNull()
    expect(lastDrawnBoxes!.length).toBe(drawn.length * 4)

    // Aligned 1:1 with `drawn`: the i-th entry's box must match `renderBoxes`
    // at that SAME source index's pruned position.
    const prunedBySource = new Map<number, number>()
    for (let i = 0; i < engine.visibleToSource.length; i++) prunedBySource.set(engine.visibleToSource[i]!, i)
    expect(drawn.length).toBeGreaterThan(0)
    for (let i = 0; i < drawn.length; i++) {
      const pruned = prunedBySource.get(drawn[i]!)!
      const po = pruned * 4
      const o = i * 4
      expect(lastDrawnBoxes![o]).toBeCloseTo(engine.renderBoxes[po]!, 10)
      expect(lastDrawnBoxes![o + 1]).toBeCloseTo(engine.renderBoxes[po + 1]!, 10)
      expect(lastDrawnBoxes![o + 2]).toBeCloseTo(engine.renderBoxes[po + 2]!, 10)
      expect(lastDrawnBoxes![o + 3]).toBeCloseTo(engine.renderBoxes[po + 3]!, 10)
    }

    engine.render(1450) // done
    expect(engine.transitioning).toBe(false)
    expect(engine.lastDrawnBoxes).toBeNull()
  })

  // Regression coverage for the "toggled node flashes" bug: `render()`'s
  // node/edge cull used to query the FINAL layout directly (via the plain
  // `quad`/`edgeQuad`), even while a transition was interpolating a
  // survivor's DRAWN position somewhere else entirely. A survivor whose own
  // final box lands outside the viewport — which a large-enough reflow can
  // easily produce, especially for a node whose recentring shifts it far
  // (the ROOT above all: its own position centres over its full child set)
  // — used to be silently dropped from `cullBuffer` for however many frames
  // its final box stayed off-screen, even though its ACTUAL (interpolated)
  // position never left the viewport. See engine.ts's `Transition.nodeQuad`
  // docblock for the fix (union-box quads, queried instead of the
  // final-layout ones while a transition is running).
  describe('a survivor never flashes: it stays drawn at full opacity for the whole transition', () => {
    /** Every node present before AND after the toggle (i.e. every survivor —
     * always including the toggled node itself) must be drawn, at alpha 1,
     * at every sampled instant across the transition (0, 25, 50, 75, ~100%). */
    function assertNoFlash(
      engine: ReturnType<typeof createChartEngine>,
      renderer: Renderer & { frames: Frame[] },
      survivorSources: number[],
      transitionStart: number,
    ): void {
      const checkpoints = [0, 0.15, 0.3, 0.5, 0.7, 0.85, 0.99].map((f) => transitionStart + f * TRANSITION_MS)
      for (const t of checkpoints) {
        engine.render(t)
        const frame = renderer.frames.at(-1)!
        const visibleToSource = Array.from(engine.visibleToSource)
        for (const src of survivorSources) {
          const prunedIdx = visibleToSource.indexOf(src)
          expect(prunedIdx).toBeGreaterThanOrEqual(0) // a survivor keeps its pruned identity
          let slot = -1
          for (let s = 0; s < frame.visibleCount; s++) {
            if (frame.visible[s] === prunedIdx) {
              slot = s
              break
            }
          }
          expect(slot).toBeGreaterThanOrEqual(0) // must be drawn — the whole point of this test
          if (frame.revealAlpha !== null) expect(frame.revealAlpha[slot]).toBeCloseTo(1, 5)
        }
      }
    }

    it('holds for a ROOT toggle whose recentring pushes its final box far under a fixed camera', () => {
      const WIDE: NodeData[] = [{ id: 'a' }, { id: 'q1', parentId: 'a' }, { id: 'q2', parentId: 'a' }]
      const renderer = fakeRenderer()
      const engine = createChartEngine(renderer)
      const tree = normalize(WIDE)
      engine.setAnimate(true)
      const aIdx = tree.idToIndex.get('a')!
      const q1Idx = tree.idToIndex.get('q1')!
      const q2Idx = tree.idToIndex.get('q2')!
      const open = new Uint8Array(tree.count).fill(1)
      open[aIdx] = 0 // start collapsed: q1/q2 hidden
      const sizes = sizesFor(tree.count)
      sizes[q1Idx * 2] = 4000 // huge, asymmetric width forces a big recentre
      sizes[q2Idx * 2] = 100
      engine.setViewport(800, 600, 1)
      engine.setData(toWireTree(tree), sizes, ['a', 'q1', 'q2'], open)
      engine.render(1000) // settle the collapsed layout

      const aPrunedBefore = Array.from(engine.visibleToSource).indexOf(aIdx)
      const beforeBox = {
        x: engine.boxes[aPrunedBefore * 4]!,
        y: engine.boxes[aPrunedBefore * 4 + 1]!,
        w: engine.boxes[aPrunedBefore * 4 + 2]!,
        h: engine.boxes[aPrunedBefore * 4 + 3]!,
      }
      // Fixed camera centred on 'a's PRE-toggle box — no anchor-tracking
      // here at all (that's the vanilla layer's job); this isolates the
      // engine's OWN cull behaviour from any compensating camera move.
      const camera = {
        x: 400 - (beforeBox.x + beforeBox.w / 2),
        y: 300 - (beforeBox.y + beforeBox.h / 2),
        k: 1,
      }
      engine.setCamera(camera)
      engine.render(1000)

      engine.setOpen(aIdx, true) // reveal q1/q2, recentring 'a'
      engine.render(2000) // t=0 of the new transition

      const aPrunedAfter = Array.from(engine.visibleToSource).indexOf(aIdx)
      const afterX = engine.boxes[aPrunedAfter * 4]!
      const afterScreenX = afterX * camera.k + camera.x
      // Sanity: 'a's FINAL box really does land outside the 800-wide
      // viewport under this fixed camera — otherwise this test wouldn't
      // discriminate the bug from already-correct behaviour.
      expect(afterScreenX < -50 || afterScreenX > 850).toBe(true)

      assertNoFlash(engine, renderer, [aIdx], 2000)
    })

    it('holds for a MID-NODE toggle whose recentring pushes its final box far under a fixed camera', () => {
      const WIDE: NodeData[] = [
        { id: 'a' },
        { id: 'p', parentId: 'a' },
        { id: 'q1', parentId: 'p' },
        { id: 'q2', parentId: 'p' },
        { id: 'b', parentId: 'a' },
      ]
      const renderer = fakeRenderer()
      const engine = createChartEngine(renderer)
      const tree = normalize(WIDE)
      engine.setAnimate(true)
      const pIdx = tree.idToIndex.get('p')!
      const q1Idx = tree.idToIndex.get('q1')!
      const q2Idx = tree.idToIndex.get('q2')!
      const open = new Uint8Array(tree.count).fill(1)
      open[pIdx] = 0 // start collapsed: q1/q2 hidden
      const sizes = sizesFor(tree.count)
      sizes[q1Idx * 2] = 4000
      sizes[q2Idx * 2] = 100
      engine.setViewport(800, 600, 1)
      engine.setData(toWireTree(tree), sizes, ['a', 'p', 'q1', 'q2', 'b'], open)
      engine.render(1000)

      const pPrunedBefore = Array.from(engine.visibleToSource).indexOf(pIdx)
      const beforeBox = {
        x: engine.boxes[pPrunedBefore * 4]!,
        y: engine.boxes[pPrunedBefore * 4 + 1]!,
        w: engine.boxes[pPrunedBefore * 4 + 2]!,
        h: engine.boxes[pPrunedBefore * 4 + 3]!,
      }
      const camera = {
        x: 400 - (beforeBox.x + beforeBox.w / 2),
        y: 300 - (beforeBox.y + beforeBox.h / 2),
        k: 1,
      }
      engine.setCamera(camera)
      engine.render(1000)

      engine.setOpen(pIdx, true) // reveal q1/q2, recentring 'p'
      engine.render(2000)

      const pPrunedAfter = Array.from(engine.visibleToSource).indexOf(pIdx)
      const afterX = engine.boxes[pPrunedAfter * 4]!
      const afterScreenX = afterX * camera.k + camera.x
      expect(afterScreenX < -50 || afterScreenX > 850).toBe(true)

      // 'a' and 'b' are also survivors of this toggle (only 'p's own
      // descendants change visibility) — the invariant covers them too.
      const aIdx = tree.idToIndex.get('a')!
      const bIdx = tree.idToIndex.get('b')!
      assertNoFlash(engine, renderer, [pIdx, aIdx, bIdx], 2000)
    })
  })
})

// One-shot expand/collapse confirmation ring: fires once on the toggled
// node, and never while animation is disabled. Whether it fires for a
// SPECIFIC `setOpen` call is an explicit signal from the caller (the third
// argument, default `true`) rather than something the engine infers from how
// many distinct indices got touched — see `setOpen`'s docblock in engine.ts
// for why a distinct-index heuristic couldn't tell a bulk expandAll/
// collapseAll burst apart from a single deep toggle (both touch many indices
// before the next relayout consumes the candidate). `render(now)` is always
// called with an explicit `now` here, same discipline as the transition
// tests above.
describe('ChartEngine one-shot toggle ring', () => {
  it('flashes a ring on the toggled node, then clears it once the flash completes', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000) // all open — establishes the pre-toggle layout

    const bIndex = tree.idToIndex.get('b')!
    const bPrunedBefore = Array.from(engine.visibleToSource).indexOf(bIndex)
    expect(bPrunedBefore).toBeGreaterThanOrEqual(0)
    const bBoxBefore = [
      engine.boxes[bPrunedBefore * 4]!,
      engine.boxes[bPrunedBefore * 4 + 1]!,
      engine.boxes[bPrunedBefore * 4 + 2]!,
      engine.boxes[bPrunedBefore * 4 + 3]!,
    ]

    engine.setOpen(bIndex, false) // collapses 'c'
    engine.render(1000) // t=0 of both the layout transition and the ring
    const start = renderer.frames.at(-1)!
    expect(start.ringActive).toBe(true)
    expect(start.ringProgress).toBeCloseTo(0, 5)
    // At progress 0 the ring sits exactly on 'b's PRE-toggle box — same
    // "progress 0 reproduces the pre-toggle layout exactly" guarantee the
    // transition itself already gives, since the ring follows the same
    // interpolated (`renderBoxes`) position as the node.
    expect(start.ringBox[0]).toBeCloseTo(bBoxBefore[0]!, 10)
    expect(start.ringBox[1]).toBeCloseTo(bBoxBefore[1]!, 10)
    expect(start.ringBox[2]).toBeCloseTo(bBoxBefore[2]!, 10)
    expect(start.ringBox[3]).toBeCloseTo(bBoxBefore[3]!, 10)

    engine.render(1400) // partway through the ring's 900ms window
    const mid = renderer.frames.at(-1)!
    expect(mid.ringActive).toBe(true)
    expect(mid.ringProgress).toBeGreaterThan(0)
    expect(mid.ringProgress).toBeLessThan(1)

    engine.render(1950) // past the ring's duration
    expect(renderer.frames.at(-1)!.ringActive).toBe(false)
  })

  it('does not fire for a bulk expandAll/collapseAll-style burst when every call opts out', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)

    // Simulates what the vanilla layer's expandAll/collapseAll actually do:
    // every `setOpen` call in the burst explicitly passes `ring: false`,
    // regardless of how many distinct indices get touched before the next
    // relayout consumes the (untouched, still -1) candidate.
    engine.setOpen(tree.idToIndex.get('b')!, false, false)
    engine.setOpen(tree.idToIndex.get('d')!, false, false)
    engine.render(1000)

    expect(renderer.frames.at(-1)!.ringActive).toBe(false)
  })

  it('flashes the ring on the top node of a deep toggle, even though every descendant is also toggled', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000) // all open — establishes the pre-toggle layout

    const bIndex = tree.idToIndex.get('b')!
    const bPrunedBefore = Array.from(engine.visibleToSource).indexOf(bIndex)
    const bBoxBefore = [engine.boxes[bPrunedBefore * 4]!, engine.boxes[bPrunedBefore * 4 + 1]!]

    // Simulates the vanilla layer's deep-collapse loop: 'b' is the node the
    // user actually acted on ('c' is its only child, per DATA), so only
    // 'b's `setOpen` call asks for a ring — 'c's does not, exactly as
    // `KladApi.collapse(id, true)`'s stack loop does (see index.ts).
    // Without an explicit per-call signal, the old distinct-index heuristic
    // would have seen two distinct indices touched before the next relayout
    // and wrongly suppressed the ring for this single user action.
    engine.setOpen(bIndex, false, true)
    engine.setOpen(tree.idToIndex.get('c')!, false, false)
    engine.render(1000)

    const frame = renderer.frames.at(-1)!
    expect(frame.ringActive).toBe(true)
    expect(frame.ringBox[0]).toBeCloseTo(bBoxBefore[0]!, 10)
    expect(frame.ringBox[1]).toBeCloseTo(bBoxBefore[1]!, 10)
  })

  it('does not fire when animation is disabled', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    // animate left at its default (false) — reduced-motion hosts get no ring.
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)

    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)

    expect(renderer.frames.at(-1)!.ringActive).toBe(false)
  })

  it('drops an in-flight ring immediately when animation is disabled mid-flash', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)
    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)
    expect(renderer.frames.at(-1)!.ringActive).toBe(true)

    engine.setAnimate(false)
    engine.render(1010)
    expect(renderer.frames.at(-1)!.ringActive).toBe(false)
  })

  it('replaces the ring when a second, separate single toggle lands mid-flash — never more than one live', () => {
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)

    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000)
    expect(renderer.frames.at(-1)!.ringActive).toBe(true)

    engine.render(1100) // still mid-flash for 'b'

    const dIndex = tree.idToIndex.get('d')!
    const dPrunedBefore = Array.from(engine.visibleToSource).indexOf(dIndex)
    const dBoxBefore = [engine.boxes[dPrunedBefore * 4]!, engine.boxes[dPrunedBefore * 4 + 1]!]

    engine.setOpen(dIndex, false) // a second, genuinely separate single toggle
    engine.render(1100)
    const frame = renderer.frames.at(-1)!
    expect(frame.ringActive).toBe(true)
    // Restarted for 'd' at progress 0, not continuing (or stacking with) 'b's.
    expect(frame.ringProgress).toBeCloseTo(0, 5)
    expect(frame.ringBox[0]).toBeCloseTo(dBoxBefore[0]!, 10)
    expect(frame.ringBox[1]).toBeCloseTo(dBoxBefore[1]!, 10)
  })

  it('keeps `engine.ringActive` true after `transitioning` has already gone false', () => {
    // RING_DURATION_MS (900ms) deliberately outlives TRANSITION_DURATION_MS
    // (`TRANSITION_MS` here, see engine.ts) so the ring is still resolving after the
    // layout transition settles. A caller driving its own frame loop off only
    // `transitioning` — as the vanilla layer's `scheduleFrame` briefly did —
    // stops asking for frames the instant the transition ends and freezes
    // the ring wherever its alpha happened to be, which reads as "it doesn't
    // fade" rather than a completed animation. `ringActive` exists precisely
    // so a caller keeps scheduling for the rest of the ring's life.
    const renderer = fakeRenderer()
    const { engine, tree } = seed(renderer)
    engine.setAnimate(true)
    engine.setCamera({ x: 0, y: 0, k: 1 })
    engine.render(1000)

    engine.setOpen(tree.idToIndex.get('b')!, false)
    engine.render(1000) // t=0 of both the transition and the ring
    expect(engine.transitioning).toBe(true)
    expect(engine.ringActive).toBe(true)

    engine.render(1500) // past the layout transition, still well inside the 900ms ring
    expect(engine.transitioning).toBe(false)
    expect(engine.ringActive).toBe(true)

    engine.render(1950) // past both
    expect(engine.ringActive).toBe(false)
  })
})

// F6: setData accepts an `open` array of any length; the copy taken for F2
// must be sized to `tree.count`, not to whatever length the caller passed.
describe('ChartEngine open-length reconciliation (F6)', () => {
  it('zero-extends a short open array, degrading predictably instead of blanking the chart', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    // a -> b -> c: closing b's default-missing flag hides c but keeps b itself.
    const data = [{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }]
    const tree = normalize(data)
    engine.setViewport(800, 600, 1)
    // Only 'a' is given explicitly; 'b' and 'c' zero-extend to closed.
    engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'b', 'c'], Uint8Array.from([1]))
    engine.setCamera({ x: 0, y: 0, k: 1 })
    const drawn = engine.render()
    // 'b' stays visible (its own visibility isn't gated by its own flag); 'c'
    // is hidden because its parent 'b' defaulted to closed.
    expect(drawn.length).toBe(2)
  })

  it('ignores the tail of an open array longer than the tree', () => {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const data = [{ id: 'a' }, { id: 'b', parentId: 'a' }]
    const tree = normalize(data)
    engine.setViewport(800, 600, 1)
    const longOpen = Uint8Array.from([1, 1, 1, 1, 1])
    expect(() => engine.setData(toWireTree(tree), sizesFor(tree.count), ['a', 'b'], longOpen)).not.toThrow()
    engine.setCamera({ x: 0, y: 0, k: 1 })
    const drawn = engine.render()
    expect(drawn.length).toBe(2)
  })
})

/** A wide, shallow tree of ~`target` nodes so the block-tier draw set is large. */
function bushy(target: number): NodeData[] {
  const data: NodeData[] = [{ id: 'r' }]
  let frontier = ['r']
  let counter = 0
  while (data.length < target) {
    const next: string[] = []
    for (const p of frontier) {
      for (let i = 0; i < 4 && data.length < target; i++) {
        const id = `n${counter++}`
        data.push({ id, parentId: p })
        next.push(id)
      }
    }
    frontier = next
  }
  return data
}

function seedBushy(renderer: Renderer, target = 300) {
  const engine = createChartEngine(renderer)
  const tree = normalize(bushy(target))
  const labels = tree.indexToId.slice()
  engine.setViewport(200, 200, 1)
  engine.setData(toWireTree(tree), sizesFor(tree.count), labels, new Uint8Array(tree.count).fill(1))
  return { engine, tree }
}

/** Frames the whole chart into the viewport at the engine's current bounds. */
function frameAll(engine: ReturnType<typeof createChartEngine>, w: number, h: number) {
  engine.render(0) // ensure layout/bounds are up to date
  const cam = fit(engine.bounds, { width: w, height: h }, 20, { minK: 1e-6, maxK: 4 })
  engine.setCamera(cam)
}

describe('block-tier decimation in render()', () => {
  it('reduces the block-tier draw set and bounds it by the grid', () => {
    const r = fakeRenderer()
    const { engine } = seedBushy(r, 300)
    frameAll(engine, 200, 200)

    engine.setOptions({ blockDecimation: 0 })
    const full = engine.render(0).length
    expect(full).toBeGreaterThan(0)

    engine.setOptions({ blockDecimation: 2 })
    const decimated = engine.render(0).length
    expect(decimated).toBeLessThan(full)
    expect(decimated).toBeLessThanOrEqual(gridSizeFor({ width: 200, height: 200, dpr: 1 }, 2))
  })

  it('also decimates the edge draw set', () => {
    const r = fakeRenderer()
    const { engine } = seedBushy(r, 300)
    frameAll(engine, 200, 200)

    engine.setOptions({ blockDecimation: 0 })
    engine.render(0)
    const fullEdges = r.frames[r.frames.length - 1]!.edgeCount

    engine.setOptions({ blockDecimation: 2 })
    engine.render(0)
    const decEdges = r.frames[r.frames.length - 1]!.edgeCount
    expect(decEdges).toBeLessThan(fullEdges)
  })

  it('leaves the full tier untouched', () => {
    const r = fakeRenderer()
    const { engine } = seedBushy(r, 300)
    engine.setCamera({ x: 0, y: 0, k: 1 }) // full tier

    engine.setOptions({ blockDecimation: 0 })
    const full = engine.render(0).length
    engine.setOptions({ blockDecimation: 2 })
    const on = engine.render(0).length
    expect(on).toBe(full)
  })

  it('is bypassed while a transition is running', () => {
    const r = fakeRenderer()
    const { engine, tree } = seedBushy(r, 300)
    engine.setAnimate(true)
    engine.setOptions({ blockDecimation: 2 })
    frameAll(engine, 200, 200)

    // Toggling a node starts a transition; during it, the drawn set is the full
    // culled set (decimation is steady-state only). Close the root's first child.
    const child = tree.idToIndex.get('n0')!
    engine.setOpen(child, false)
    const duringTransition = engine.render(1).length

    // Once the transition has run its course (TRANSITION_DURATION_MS, see engine.ts),
    // the engine falls back to the steady state and — blockDecimation still
    // being on — decimation kicks back in at this same post-toggle camera.
    // A `during` count that is NOT smaller than this settled, decimated count
    // would mean decimation never actually got bypassed mid-transition.
    const afterTransition = engine.render(10_000).length
    expect(duringTransition).toBeGreaterThan(afterTransition)

    engine.setAnimate(false)
    engine.setOptions({ blockDecimation: 0 })
    const fullSteady = engine.render(10_001).length
    expect(fullSteady).toBeGreaterThan(0)
  })
})

describe('the connector style as an option', () => {
  /** A parent and two children, framed so every connector is on screen. */
  function threeNodes() {
    const renderer = fakeRenderer()
    const engine = createChartEngine(renderer)
    const tree = normalize([{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'a' }])
    engine.setViewport(1000, 1000, 1)
    engine.setData(
      toWireTree(tree),
      sizesFor(tree.count),
      ['a', 'b', 'c'],
      new Uint8Array(tree.count).fill(1),
    )
    engine.setCamera({ x: 400, y: 400, k: 1 })
    return { renderer, engine }
  }

  it('overrides the one the layout asks for', () => {
    const { renderer, engine } = threeNodes()
    engine.setOptions({ layout: 'tidy', edgeStyle: 'spoke' })
    engine.render()
    expect(renderer.frames.at(-1)!.edgeStyle).toBe('spoke')
  })

  it('leaves the layout in charge when it is not given', () => {
    const { renderer, engine } = threeNodes()
    engine.setOptions({ layout: 'file' })
    engine.render()
    expect(renderer.frames.at(-1)!.edgeStyle).toBe('folder')
  })

  it('rebuilds the edge index when the style changes, not just the paint', () => {
    // `'none'` skips building the index and its whole quadtree — see
    // `edgeStyleDrawsConnectors`. So coming back from it has to relayout, not
    // repaint: a frame drawn from the old index would have no connectors and
    // no way to get them back until something unrelated dirtied the layout.
    const { renderer, engine } = threeNodes()
    engine.setOptions({ layout: 'tidy', edgeStyle: 'none' })
    engine.render()
    expect(renderer.frames.at(-1)!.edgeCount).toBe(0)

    engine.setOptions({ edgeStyle: 'tiered' })
    engine.render()
    const back = renderer.frames.at(-1)!
    expect(back.edgeStyle).toBe('tiered')
    expect(back.edgeCount).toBeGreaterThan(0)
  })
})
