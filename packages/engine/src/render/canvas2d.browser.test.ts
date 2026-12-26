import { describe, expect, it } from 'vitest'
import { createCanvas2DRenderer } from './canvas2d.js'
import { createTextMeasurer } from '../text/measure.js'
import { DEFAULT_THEME } from './theme.js'
import type { Frame } from './renderer.js'

function makeCanvas(width = 400, height = 300): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  document.body.appendChild(canvas)
  return canvas
}

function measurerFor(font: string) {
  const probe = document.createElement('canvas').getContext('2d')!
  probe.font = font
  return createTextMeasurer({ measureWidth: (t) => probe.measureText(t).width })
}

/**
 * Two boxes, child below parent.
 *
 * `edges`/`edgeCount` default to whatever `visible`/`visibleCount` resolve to
 * (explicit override or the `2` default) rather than fixed values: most of
 * these tests only ever touch `visibleCount`, and if `edgeCount` stayed
 * pinned at `2` while a test set `visibleCount: 0`, the edge-stroking loop
 * would walk two "edge" slots that no longer correspond to anything the
 * caller set up.
 */
function frame(overrides: Partial<Frame> = {}): Frame {
  const visibleCount = overrides.visibleCount ?? 2
  const edgeCount = overrides.edgeCount ?? visibleCount
  return {
    boxes: Float64Array.from([0, 0, 100, 50, 0, 100, 100, 50]),
    parent: Int32Array.from([-1, 0]),
    visible: Uint32Array.from([0, 1]),
    visibleCount,
    edges: Uint32Array.from([0, 1]),
    edgeCount,
    labels: ['Root', 'Child'],
    camera: { x: 10, y: 10, k: 1 },
    dpr: 1,
    tier: 'full',
    edgeStyle: 'tiered',
    sectors: null,
    hasHidden: null,
    branchOf: null,
    branchDepth: null,
    horizontal: false,
    rtl: false,
    highlight: null,
    highlightAlpha: 1,
    selected: null,
    dragIndex: -1,
    dropIndex: -1,
    dropMode: 'into',
    dropValid: true,
    revealAlpha: null,
    edgeAlpha: null,
    ghostBoxes: new Float64Array(0),
    ghostAlpha: new Float32Array(0),
    ghostCount: 0,
    ringActive: false,
    ringBox: new Float64Array(4),
    ringProgress: 0,
    // No edge flows unless a test asks for one — `null` is the common case and
    // the one every test here predates. Both are spelled out rather than left
    // to `overrides`: spreading a `Partial<Frame>` makes every key optional,
    // so a required field that only ever arrives that way does not satisfy
    // `Frame` even when every caller happens to pass it.
    edgeFlow: null,
    edgeFlowSeconds: 0,
    ...overrides,
  }
}

function pixelAt(canvas: HTMLCanvasElement, x: number, y: number): Uint8ClampedArray {
  return canvas.getContext('2d')!.getImageData(x, y, 1, 1).data
}

/**
 * The off-screen arrows a renderer draws on `canvas`: each is a moveTo at its
 * tip, inside the view, then three corners — the notch straight behind the tip
 * second, the middle of its back between the other two.
 */
function recordArrows(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const points: Array<[string, number, number]> = []
  const moveTo = ctx.moveTo.bind(ctx)
  const lineTo = ctx.lineTo.bind(ctx)
  ctx.moveTo = (x: number, y: number) => {
    points.push(['M', x, y])
    moveTo(x, y)
  }
  ctx.lineTo = (x: number, y: number) => {
    points.push(['L', x, y])
    lineTo(x, y)
  }
  const all = (): Array<{ tip: [number, number]; back: [number, number]; angle: number }> => {
    const found: Array<{ tip: [number, number]; back: [number, number]; angle: number }> = []
    for (let i = 0; i + 3 < points.length; i++) {
      const [op, x, y] = points[i]!
      if (op !== 'M' || x < 0 || x > canvas.width || y < 0 || y > canvas.height) continue
      if (points[i + 3]![0] !== 'L' || points[i + 4]?.[0] === 'L') continue
      if (points[i + 1]![0] !== 'L' || points[i + 2]![0] !== 'L') continue
      const [, nx, ny] = points[i + 2]!
      const [, lx, ly] = points[i + 1]!
      const [, rx, ry] = points[i + 3]!
      found.push({ tip: [x, y], back: [(lx + rx) / 2, (ly + ry) / 2], angle: Math.atan2(y - ny, x - nx) })
    }
    return found
  }
  return {
    only: () => {
      const found = all()
      expect(found).toHaveLength(1)
      return found[0]!
    },
  }
}

describe('createCanvas2DRenderer', () => {
  it("fades a node's 'more inside' mark with the node, so one not revealed yet shows none", () => {
    const canvas = makeCanvas()
    const ctx = canvas.getContext('2d')!
    const dots: number[] = []
    const fill = ctx.fill.bind(ctx)
    let arced = false
    const arc = ctx.arc.bind(ctx)
    ctx.arc = (...args: Parameters<typeof arc>) => {
      arced = true
      arc(...args)
    }
    ctx.fill = () => {
      if (arced) dots.push(ctx.globalAlpha)
      arced = false
      fill()
    }
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    const hasHidden = Uint8Array.of(0, 1)
    renderer.draw(frame({ hasHidden }))
    renderer.draw(frame({ hasHidden, revealAlpha: Float32Array.of(1, 0.5) }))
    renderer.draw(frame({ hasHidden, revealAlpha: Float32Array.of(1, 0) }))
    expect(dots).toEqual([0.75, 0.375])
  })

  it('turns an off-screen arrow to its new way over a few frames, not in one', () => {
    const canvas = makeCanvas()
    const ctx = canvas.getContext('2d')!
    const points: Array<[string, number, number]> = []
    const moveTo = ctx.moveTo.bind(ctx)
    const lineTo = ctx.lineTo.bind(ctx)
    ctx.moveTo = (x: number, y: number) => {
      points.push(['M', x, y])
      moveTo(x, y)
    }
    ctx.lineTo = (x: number, y: number) => {
      points.push(['L', x, y])
      lineTo(x, y)
    }
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    // The way the last-drawn arrow by the left edge points, from its notch to its tip.
    const leftArrow = (): number => {
      let angle = NaN
      for (let i = 0; i + 3 < points.length; i++) {
        const [op, x, y] = points[i]!
        if (op !== 'M' || x > 30 || points[i + 3]![0] !== 'L' || points[i + 4]?.[0] === 'L') continue
        const [, nx, ny] = points[i + 2]!
        angle = Math.atan2(y - ny, x - nx)
      }
      return angle
    }
    const at = (y0: number, seconds: number): Frame =>
      frame({
        boxes: Float64Array.from([-900, y0, 100, 50, 200, 100, 100, 50]),
        parent: Int32Array.from([-1, -1]),
        visibleCount: 2,
        edgeCount: 0,
        camera: { x: 0, y: 0, k: 1 },
        links: Int32Array.from([0, 1]),
        linkColors: ['#00ff00'],
        edgeFlowSeconds: seconds,
      })
    // The far end below the line: down and to the left.
    renderer.draw(at(260, 0))
    const down = leftArrow()
    expect(down).toBeCloseTo((3 * Math.PI) / 4, 5)
    // It moves above the line: a frame later the arrow is on its way up, not there.
    points.length = 0
    renderer.draw(at(-200, 0.016))
    // The short way round from down-left to up-left is through left: the
    // angle grows past 3π/4 towards 5π/4 (atan2 wraps that to -3π/4).
    const turning = leftArrow()
    expect(turning).toBeGreaterThan(down + 0.05)
    expect(turning).toBeLessThan((5 * Math.PI) / 4 - 0.05)
    // And given time it gets there: up and to the left.
    points.length = 0
    renderer.draw(at(-200, 2))
    expect(Math.abs(leftArrow())).toBeCloseTo((3 * Math.PI) / 4, 5)
  })

  it('points the off-screen arrow at where the end is: down and left for one below to the left', () => {
    const canvas = makeCanvas()
    const ctx = canvas.getContext('2d')!
    // Each arrow starts with a moveTo at its tip, then three corners.
    const points: Array<[string, number, number]> = []
    const moveTo = ctx.moveTo.bind(ctx)
    const lineTo = ctx.lineTo.bind(ctx)
    ctx.moveTo = (x: number, y: number) => {
      points.push(['M', x, y])
      moveTo(x, y)
    }
    ctx.lineTo = (x: number, y: number) => {
      points.push(['L', x, y])
      lineTo(x, y)
    }
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(
      frame({
        // Node 0 far off to the left and below; node 1 in view, a row up.
        boxes: Float64Array.from([-900, 200, 100, 50, 200, 0, 100, 50]),
        parent: Int32Array.from([-1, -1]),
        visibleCount: 2,
        edgeCount: 0,
        camera: { x: 0, y: 0, k: 1 },
        links: Int32Array.from([0, 1]),
        linkColors: ['#00ff00'],
      }),
    )
    // The arrow by the left edge of the view: a tip followed by three corners.
    const at = points.findIndex(
      ([op, x], i) => op === 'M' && x < 20 && points[i + 3]?.[0] === 'L' && points[i + 4]?.[0] !== 'L',
    )
    expect(at).toBeGreaterThanOrEqual(0)
    const [, tx, ty] = points[at]!
    const [, nx, ny] = points[at + 2]! // the notch, straight behind the tip
    // Behind the tip is up and to the right, so it points down and to the left…
    expect(nx).toBeGreaterThan(tx)
    expect(ny).toBeLessThan(ty)
    // …and it hangs below the line it is on, the side it points to. The
    // link runs along the gap between the two rows, between y 50 and 200.
    expect(ty).toBeGreaterThan(ny)
  })

  it('draws the off-screen arrow big enough to see: 8px from tip to back on a 1px line', () => {
    const canvas = makeCanvas()
    const arrows = recordArrows(canvas)
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(
      frame({
        boxes: Float64Array.from([100, -500, 100, 50, 100, 100, 100, 50]),
        camera: { x: 0, y: 0, k: 1 },
      }),
    )
    const { tip, back } = arrows.only()
    expect(Math.hypot(tip[0] - back[0], tip[1] - back[1])).toBeGreaterThanOrEqual(8)
  })

  it('draws one arrow where several lines leave the view side by side the same way', () => {
    // Two spokes from a parent far above, 10px apart where they leave the top
    // of the view, both pointing up and left: one arrow says it, two overlap.
    const canvas = makeCanvas()
    const arrows = recordArrows(canvas)
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(
      frame({
        boxes: Float64Array.from([0, -5000, 100, 50, 100, 100, 100, 50, 110, 100, 100, 50]),
        parent: Int32Array.from([-1, 0, 0]),
        visible: Uint32Array.from([1, 2]),
        visibleCount: 2,
        edges: Uint32Array.from([1, 2]),
        edgeCount: 2,
        labels: ['Root', 'A', 'B'],
        edgeStyle: 'spoke',
        camera: { x: 0, y: 0, k: 1 },
      }),
    )
    arrows.only()
    // And the line whose arrow was left out ends beside the one drawn, not
    // on past it to the edge: B's spoke crosses y 1 at x 157.8.
    expect([pixelAt(canvas, 157, 1)[3], pixelAt(canvas, 158, 1)[3]]).toEqual([0, 0])
  })

  it('leaves what is under a line alone between the edge of the view and its arrow', () => {
    // A connector from a parent far above the view to a child in it, over a
    // group box tinted solid red: between the edge and the arrow the line is
    // not drawn, and the box shows — not a hole in the canvas.
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(
      canvas,
      {
        ...DEFAULT_THEME,
        groupFill: 'rgb(255, 0, 0)',
        groupStroke: 'transparent',
        groupTitle: 'transparent',
      },
      measurerFor,
    )
    renderer.resize(400, 300, 1)
    renderer.draw(
      frame({
        boxes: Float64Array.from([100, -500, 100, 50, 100, 100, 100, 50]),
        camera: { x: 0, y: 0, k: 1 },
        groups: {
          boxes: Float64Array.from([50, -200, 200, 400]),
          titles: [''],
          styles: [null],
          alpha: Float32Array.from([1]),
          count: 1,
          slotOf: Int32Array.from([-1, -1]),
        },
      }),
    )
    expect(Array.from(pixelAt(canvas, 150, 2))).toEqual([255, 0, 0, 255])
    // The line itself is still drawn below its arrow.
    expect(Array.from(pixelAt(canvas, 150, 60))).not.toEqual([255, 0, 0, 255])
  })

  it('sits the off-screen arrow on a rounded bend where the edge cuts it, pointing at the end', () => {
    const canvas = makeCanvas()
    const arrows = recordArrows(canvas)
    const renderer = createCanvas2DRenderer(canvas, { ...DEFAULT_THEME, edgeCornerRadius: 40 }, measurerFor)
    renderer.resize(400, 300, 1)
    // The parent's stem at x -10, out of sight; its first bend — a quarter
    // circle of radius 40 round (30, 85) — is cut by the left edge of the view.
    renderer.draw(
      frame({ boxes: Float64Array.from([-60, 0, 100, 50, 250, 200, 100, 50]), camera: { x: 0, y: 0, k: 1 } }),
    )
    const { back, angle } = arrows.only()
    // Its back on the arc, not on the square corner the arc rounds off…
    expect(Math.abs(Math.hypot(back[0] - 30, back[1] - 85) - 40)).toBeLessThan(1)
    // …and pointing up and to the left, where the parent's end is.
    expect(angle).toBeCloseTo((-3 * Math.PI) / 4, 5)
  })

  it('fades the links that do not touch the focused node, and only with one to focus', () => {
    const canvas = makeCanvas()
    const ctx = canvas.getContext('2d')!
    const strokes: Array<[string, number]> = []
    const stroke = ctx.stroke.bind(ctx)
    ctx.stroke = (...args: [Path2D?]) => {
      strokes.push([String(ctx.strokeStyle), ctx.globalAlpha])
      stroke(...(args as []))
    }
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    const three: Partial<Frame> = {
      boxes: Float64Array.from([60, 0, 100, 50, 0, 100, 100, 50, 150, 100, 100, 50]),
      parent: Int32Array.from([-1, 0, 0]),
      visible: Uint32Array.from([0, 1, 2]),
      visibleCount: 3,
      edges: Uint32Array.from([0, 1, 2]),
      edgeCount: 3,
      labels: ['Root', 'A', 'B'],
      links: Int32Array.from([1, 2, 0, 1]),
      linkColors: ['#ff00ff', '#00ff00'],
    }
    const linkStrokes = (): Array<[string, number]> =>
      strokes.filter(([c]) => c === '#ff00ff' || c === '#00ff00').sort(([a], [b]) => a.localeCompare(b))
    renderer.draw(frame({ ...three, linkFocus: 2 }))
    // Node 2 is on the magenta link only: magenta stays, green fades.
    expect(linkStrokes()).toEqual([
      ['#00ff00', 0.15],
      ['#ff00ff', 1],
    ])
    strokes.length = 0
    // Focus on a node no link touches: nothing fades.
    renderer.draw(frame({ ...three, links: Int32Array.from([1, 2]), linkColors: ['#ff00ff'], linkFocus: 0 }))
    expect(linkStrokes()).toEqual([['#ff00ff', 1]])
  })

  it('draws a node where the camera puts it', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(frame())

    // Node 0 spans screen x 10..110, y 10..60. Its centre must not be blank.
    const inside = pixelAt(canvas, 60, 35)
    expect(inside[3]).toBeGreaterThan(0)
    // Far corner is untouched.
    const outside = pixelAt(canvas, 380, 290)
    expect(outside[3]).toBe(0)
  })

  it('scales the backing store by dpr but keeps camera units in CSS pixels', () => {
    const canvas = makeCanvas(800, 600)
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 2)
    expect(canvas.width).toBe(800)
    expect(canvas.height).toBe(600)

    renderer.draw(frame())
    // The same world point lands at twice the device pixel offset.
    expect(pixelAt(canvas, 120, 70)[3]).toBeGreaterThan(0)
  })

  it('batches every edge into one path regardless of node count', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)

    const count = 50
    const boxes = new Float64Array(count * 4)
    const parent = new Int32Array(count)
    const visible = new Uint32Array(count)
    for (let i = 0; i < count; i++) {
      boxes[i * 4] = (i % 10) * 30
      boxes[i * 4 + 1] = Math.floor(i / 10) * 60
      boxes[i * 4 + 2] = 20
      boxes[i * 4 + 3] = 20
      parent[i] = i === 0 ? -1 : i - 1
      visible[i] = i
    }
    renderer.draw(
      frame({ boxes, parent, visible, visibleCount: count, edges: visible, edgeCount: count, labels: [] }),
    )
    expect(renderer.stats.lastDrawCalls.edgeStrokes).toBe(1)
  })

  it('skips text entirely at the block tier', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(frame({ tier: 'block' }))
    expect(renderer.stats.lastDrawCalls.labels).toBe(0)
  })

  it('draws one label per visible node at the label tier', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(frame({ tier: 'label' }))
    expect(renderer.stats.lastDrawCalls.labels).toBe(2)
  })

  it('clears the previous frame', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(frame())
    expect(pixelAt(canvas, 60, 35)[3]).toBeGreaterThan(0)

    renderer.draw(frame({ visibleCount: 0, visible: new Uint32Array(0) }))
    expect(pixelAt(canvas, 60, 35)[3]).toBe(0)
  })

  it('draws nothing and does not throw on an empty frame', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    expect(() =>
      renderer.draw(
        frame({
          boxes: new Float64Array(0),
          parent: new Int32Array(0),
          visible: new Uint32Array(0),
          visibleCount: 0,
          labels: [],
        }),
      ),
    ).not.toThrow()
  })

  // `theme.blockFill` — the `block` tier's own, independently adjustable
  // fill, defaulting to `'transparent'` (see theme.ts's docblock) so the
  // far-zoom shape-only tier shows the tree's connector skeleton rather than
  // a wall of solid `nodeFill` boxes by default.
  describe('block-tier fill (theme.blockFill)', () => {
    it('draws nothing for a node at the block tier under the DEFAULT theme (blockFill: transparent)', () => {
      const canvas = makeCanvas()
      const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
      renderer.resize(400, 300, 1)
      renderer.draw(frame({ tier: 'block' }))
      // Node 0 spans screen x 10..110, y 10..60 (see the `frame()` docblock
      // above) — its centre must be untouched: no fill, no stroke (the
      // latter already skipped at `block` regardless of `blockFill`).
      expect(pixelAt(canvas, 60, 35)[3]).toBe(0)
    })

    it('fills a node at the block tier once blockFill is set to an opaque colour', () => {
      const canvas = makeCanvas()
      const renderer = createCanvas2DRenderer(canvas, { ...DEFAULT_THEME, blockFill: '#ff00ff' }, measurerFor)
      renderer.resize(400, 300, 1)
      renderer.draw(frame({ tier: 'block' }))
      const pixel = pixelAt(canvas, 60, 35)
      expect(pixel[3]).toBeGreaterThan(0) // opaque: something was painted
      expect(pixel[0]).toBeGreaterThan(200) // red channel of #ff00ff
      expect(pixel[1]).toBeLessThan(50) // green channel
      expect(pixel[2]).toBeGreaterThan(200) // blue channel
    })

    it('never fills a REMOVED (ghost) node at the block tier when blockFill is transparent', () => {
      const canvas = makeCanvas()
      const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
      renderer.resize(400, 300, 1)
      renderer.draw(
        frame({
          tier: 'block',
          visibleCount: 0,
          visible: new Uint32Array(0),
          edgeCount: 0,
          ghostBoxes: Float64Array.from([0, 0, 100, 50]),
          ghostAlpha: Float32Array.from([1]),
          ghostCount: 1,
        }),
      )
      expect(pixelAt(canvas, 60, 35)[3]).toBe(0)
    })

    it('still uses nodeFill (not blockFill) at the label tier', () => {
      const canvas = makeCanvas()
      const renderer = createCanvas2DRenderer(
        canvas,
        { ...DEFAULT_THEME, nodeFill: '#00ff00', blockFill: '#ff00ff' },
        measurerFor,
      )
      renderer.resize(400, 300, 1)
      renderer.draw(frame({ tier: 'label' }))
      const pixel = pixelAt(canvas, 60, 35)
      expect(pixel[0]).toBeLessThan(50) // red channel of #00ff00, not #ff00ff
      expect(pixel[1]).toBeGreaterThan(200) // green channel of #00ff00
    })

    it('still uses nodeFill (not blockFill) at the full tier', () => {
      const canvas = makeCanvas()
      const renderer = createCanvas2DRenderer(
        canvas,
        { ...DEFAULT_THEME, nodeFill: '#00ff00', blockFill: '#ff00ff' },
        measurerFor,
      )
      renderer.resize(400, 300, 1)
      renderer.draw(frame({ tier: 'full' }))
      const pixel = pixelAt(canvas, 60, 35)
      expect(pixel[0]).toBeLessThan(50)
      expect(pixel[1]).toBeGreaterThan(200)
    })

    it('still shows a highlighted node at the block tier even when blockFill is transparent', () => {
      const canvas = makeCanvas()
      const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
      renderer.resize(400, 300, 1)
      renderer.draw(frame({ tier: 'block', highlight: Uint8Array.from([1, 0]) }))
      // Node 0 is highlighted — it must still paint `highlightFill`, the
      // deliberate exception `theme.blockFill`'s "skip the fill" rule
      // carves out (see canvas2d.ts's node-drawing loop).
      expect(pixelAt(canvas, 60, 35)[3]).toBeGreaterThan(0)
      // Node 1 (unhighlighted; screen x 10..110, y 110..160) stays untouched,
      // same as the plain case above.
      expect(pixelAt(canvas, 60, 135)[3]).toBe(0)
    })
  })

  it('tints a highlighted node differently from an unhighlighted one', () => {
    const plain = makeCanvas()
    const plainRenderer = createCanvas2DRenderer(plain, DEFAULT_THEME, measurerFor)
    plainRenderer.resize(400, 300, 1)
    plainRenderer.draw(frame())

    const lit = makeCanvas()
    const litRenderer = createCanvas2DRenderer(lit, DEFAULT_THEME, measurerFor)
    litRenderer.resize(400, 300, 1)
    litRenderer.draw(frame({ highlight: Uint8Array.from([1, 0]) }))

    expect(Array.from(pixelAt(lit, 60, 35))).not.toEqual(Array.from(pixelAt(plain, 60, 35)))
  })
})

describe('highlighted path edges', () => {
  // Parent 0 at y 0..50, child 1 at y 100..150, both 100 wide at x 0. With
  // camera {10,10,1} the connector runs down the shared centre line at screen
  // x = 60, between screen y 60 and y 110 — so y 85 is on the elbow's vertical
  // leg, clear of either box.
  const ON_THE_EDGE = { x: 60, y: 85 }

  it('draws an edge in the ordinary colour when nothing is highlighted', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(frame())

    const [r, , b, a] = pixelAt(canvas, ON_THE_EDGE.x, ON_THE_EDGE.y)
    expect(a).toBeGreaterThan(0)
    // DEFAULT_THEME.edgeStroke is #d4d4d8 — a neutral grey, i.e. r ~= g ~= b.
    expect(Math.abs(r! - b!)).toBeLessThan(12)
  })

  // An edge is "on the path" when BOTH its endpoints are highlighted, which
  // for a root-to-node chain is exactly the edges along it. Without this the
  // nodes light up but the route between them does not, so what the eye gets
  // is a scatter of lit boxes rather than a way through the tree.
  it('draws an edge in the highlight colour when both its endpoints are lit', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    renderer.draw(frame({ highlight: Uint8Array.from([1, 1]) }))

    const [r, g, b] = pixelAt(canvas, ON_THE_EDGE.x, ON_THE_EDGE.y)
    // DEFAULT_THEME.edgeHighlightStroke is #f59e0b: strongly warm, so red
    // dominates blue by a wide margin — the one thing that cannot be true of
    // the neutral grey it replaces.
    expect(r!).toBeGreaterThan(b! + 80)
    expect(g!).toBeGreaterThan(b!)
  })

  it('haloes the lit path when the theme asks for a glow, and not otherwise', () => {
    // Six pixels off the line, where the stroke itself never reaches: the only
    // thing that can put ink there is the halo. See `Theme.edgeHighlightGlow`.
    const BESIDE = { x: ON_THE_EDGE.x + 6, y: ON_THE_EDGE.y }

    const plain = makeCanvas()
    const plainRenderer = createCanvas2DRenderer(plain, DEFAULT_THEME, measurerFor)
    plainRenderer.resize(400, 300, 1)
    plainRenderer.draw(frame({ highlight: Uint8Array.from([1, 1]) }))
    expect(pixelAt(plain, BESIDE.x, BESIDE.y)[3]).toBe(0)

    const lit = makeCanvas()
    const litRenderer = createCanvas2DRenderer(lit, { ...DEFAULT_THEME, edgeHighlightGlow: 10 }, measurerFor)
    litRenderer.resize(400, 300, 1)
    litRenderer.draw(frame({ highlight: Uint8Array.from([1, 1]) }))
    const [r, , b, a] = pixelAt(lit, BESIDE.x, BESIDE.y)
    expect(a).toBeGreaterThan(0)
    // The halo is the highlight's own colour (#f59e0b), not a grey smear.
    expect(r!).toBeGreaterThan(b!)

    // ...and it does not leak onto whatever is drawn after it: the node box
    // below the line would wear the same shadow if the renderer left it set.
    const insideNode = pixelAt(lit, 60, 130)
    expect(insideNode[3]).toBeGreaterThan(0)
  })

  it('draws each connector in the colour of the node it leads to when asked', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(
      canvas,
      { ...DEFAULT_THEME, edgeBranchColours: true, palette: ['#e11d48'] },
      measurerFor,
    )
    renderer.resize(400, 300, 1)
    // One branch, so the child's fill is the palette's first entry — strongly
    // warm, where the default `edgeStroke` is a neutral grey.
    renderer.draw(frame({ branchOf: Int32Array.from([-1, 0]), branchDepth: Int32Array.from([0, 0]) }))

    const [r, , b, a] = pixelAt(canvas, ON_THE_EDGE.x, ON_THE_EDGE.y)
    expect(a).toBeGreaterThan(0)
    expect(r!).toBeGreaterThan(b! + 80)
  })

  it('leaves an edge ordinary when only one endpoint is lit', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)
    // Only the child. A highlight that lights a node without lighting its
    // parent says nothing about the connector between them — a search result
    // deep in the tree must not imply a route it was never asked to draw.
    renderer.draw(frame({ highlight: Uint8Array.from([0, 1]) }))

    const [r, , b] = pixelAt(canvas, ON_THE_EDGE.x, ON_THE_EDGE.y)
    expect(Math.abs(r! - b!)).toBeLessThan(12)
  })

  it('reports the second stroke pass only when a path is actually lit', () => {
    const canvas = makeCanvas()
    const renderer = createCanvas2DRenderer(canvas, DEFAULT_THEME, measurerFor)
    renderer.resize(400, 300, 1)

    renderer.draw(frame())
    expect(renderer.stats.lastDrawCalls.edgeStrokes).toBe(1)

    // A highlight with no lit EDGE in it must not pay for a second pass.
    renderer.draw(frame({ highlight: Uint8Array.from([0, 1]) }))
    expect(renderer.stats.lastDrawCalls.edgeStrokes).toBe(1)

    // Two children, so one edge stays ordinary while the other is lit: the
    // ordinary pass no longer strokes an empty path (connectors are grouped,
    // and a group with nothing in it is not drawn), so a chart whose ONLY
    // edge is lit now costs one stroke rather than two. What this is really
    // asserting — that lighting a path adds a pass — needs an unlit edge to
    // still be there.
    const pair = frame({
      boxes: Float64Array.from([0, 0, 100, 50, 0, 100, 100, 50, 150, 100, 100, 50]),
      parent: Int32Array.from([-1, 0, 0]),
      visible: Uint32Array.from([0, 1, 2]),
      visibleCount: 3,
      edges: Uint32Array.from([1, 2]),
      edgeCount: 2,
      labels: ['Root', 'Child', 'Other'],
      highlight: Uint8Array.from([1, 1, 0]),
    })
    renderer.draw(pair)
    expect(renderer.stats.lastDrawCalls.edgeStrokes).toBe(2)
  })
})
