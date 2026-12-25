import { describe, expect, it } from 'vitest'
import {
  edgeAnchors,
  edgeBBox,
  edgeStyleDrawsConnectors,
  markLength,
  stackedStub,
  FOLDER_SPINE_FRAC,
  HIDDEN_DOT_PX,
  HIDDEN_STUB_PX,
  hiddenStub,
} from './edge-geometry.js'
import { stackGeometry } from '../layout/stack.js'

// A parent row and a child row indented under it, the shape the `file` layout
// produces: same width, same height, the child one indent to the right and one
// row down.
const PARENT = { x: 0, y: 0, w: 300, h: 20 }
const CHILD = { x: 18, y: 24, w: 300, h: 20 }

const anchors = (style: Parameters<typeof edgeAnchors>[0], rtl = false) =>
  edgeAnchors(style, false, rtl, PARENT.x, PARENT.y, PARENT.w, PARENT.h, CHILD.x, CHILD.y, CHILD.w, CHILD.h)

describe('edgeAnchors', () => {
  it('runs the folder spine down the indent gutter, not across the row', () => {
    const a = anchors('folder')
    // Halfway between the two LEADING edges — i.e. the middle of the indent.
    // Deriving it from the parent's own WIDTH instead (the obvious-looking
    // alternative) lands the spine on top of the child's leading edge on a
    // list of uniform full-width rows, which draws a stub instead of a guide
    // line.
    expect(a.px).toBeCloseTo(PARENT.x + (CHILD.x - PARENT.x) * FOLDER_SPINE_FRAC)
    expect(a.px).toBeCloseTo(9)
    expect(a.px).toBeLessThan(CHILD.x)
    expect(a.py).toBe(PARENT.y + PARENT.h)
    expect(a.cx).toBe(CHILD.x)
    expect(a.cy).toBe(CHILD.y + CHILD.h / 2)
  })

  it('puts every child of one parent on the same spine', () => {
    // The property that makes a run of siblings read as one guide line rather
    // than a bracket per row: the spine's x may not depend on which child the
    // edge leads to.
    const first = anchors('folder')
    const later = edgeAnchors('folder', false, false, 0, 0, 300, 20, 18, 500, 300, 20)
    expect(later.px).toBeCloseTo(first.px)
  })

  it('mirrors the folder spine for a right-to-left list', () => {
    const a = anchors('folder', true)
    expect(a.px).toBeCloseTo(
      PARENT.x + PARENT.w + (CHILD.x + CHILD.w - (PARENT.x + PARENT.w)) * FOLDER_SPINE_FRAC,
    )
    expect(a.cx).toBe(CHILD.x + CHILD.w)
  })

  it('runs a spoke between the two centres', () => {
    const a = anchors('spoke')
    expect(a.px).toBe(PARENT.x + PARENT.w / 2)
    expect(a.py).toBe(PARENT.y + PARENT.h / 2)
    expect(a.cx).toBe(CHILD.x + CHILD.w / 2)
    expect(a.cy).toBe(CHILD.y + CHILD.h / 2)
  })

  it('leaves the tiered elbow exactly as it was', () => {
    const vertical = anchors('tiered')
    expect(vertical.px).toBe(PARENT.x + PARENT.w / 2)
    expect(vertical.py).toBe(PARENT.y + PARENT.h)
    expect(vertical.cx).toBe(CHILD.x + CHILD.w / 2)
    expect(vertical.cy).toBe(CHILD.y)

    const horizontal = edgeAnchors('tiered', true, false, 0, 0, 300, 20, 18, 24, 300, 20)
    expect(horizontal.px).toBe(PARENT.x + PARENT.w)
    expect(horizontal.py).toBe(PARENT.y + PARENT.h / 2)
    expect(horizontal.cx).toBe(CHILD.x)
    expect(horizontal.cy).toBe(CHILD.y + CHILD.h / 2)
  })

  it.each(['tiered', 'bezier'] as const)(
    'joins a child behind its parent (bt, rl) by the facing edges: %s',
    (style) => {
      const up = edgeAnchors(style, false, false, 0, 100, 120, 40, 0, 0, 120, 40)
      expect(up).toEqual({ px: 60, py: 100, cx: 60, cy: 40 })
      const left = edgeAnchors(style, true, false, 200, 0, 120, 40, 0, 0, 120, 40)
      expect(left).toEqual({ px: 200, py: 20, cx: 120, cy: 20 })
      // Touching cards (`spacing: 0`) still meet at the shared edge.
      const touching = edgeAnchors(style, true, false, 120, 0, 120, 40, 0, 0, 120, 40)
      expect(touching).toEqual({ px: 120, py: 20, cx: 120, cy: 20 })
    },
  )

  it('joins a group box behind its parent by the facing edges', () => {
    const up = edgeAnchors('tiered', false, false, 0, 100, 120, 40, 0, 0, 120, 60, true)
    expect(up).toEqual({ px: 60, py: 100, cx: 60, cy: 60 })
    const left = edgeAnchors('bezier', true, false, 200, 0, 120, 40, 0, 0, 150, 40, true)
    expect(left).toEqual({ px: 200, py: 20, cx: 150, cy: 20 })
  })

  it('degenerates rather than producing NaN for a style that draws nothing', () => {
    const a = anchors('none')
    expect(a.px).toBe(a.cx)
    expect(a.py).toBe(a.cy)
    expect(Number.isFinite(a.px)).toBe(true)
  })
})

describe('hiddenStub', () => {
  it.each([
    ['tb', false, false, { x: 70, y: 60, dx: 0, dy: 1 }],
    ['bt', false, true, { x: 70, y: 20, dx: 0, dy: -1 }],
    ['lr', true, false, { x: 130, y: 40, dx: 1, dy: 0 }],
    ['rl', true, true, { x: 10, y: 40, dx: -1, dy: 0 }],
  ] as const)('points the way the branch opens in %s', (_name, horizontal, reversed, want) => {
    expect(hiddenStub('bezier', horizontal, false, 10, 20, 120, 40, reversed)).toEqual(want)
  })
})

describe('edgeStyleDrawsConnectors', () => {
  it('is false only for none', () => {
    expect(edgeStyleDrawsConnectors('none')).toBe(false)
    for (const style of ['tiered', 'folder', 'spoke'] as const) {
      expect(edgeStyleDrawsConnectors(style)).toBe(true)
    }
  })
})

describe('edgeBBox', () => {
  it('spans the two anchors whichever way round they are', () => {
    expect(edgeBBox({ px: 10, py: 4, cx: 2, cy: 30 })).toEqual({ x: 2, y: 4, w: 8, h: 26 })
    expect(edgeBBox({ px: 2, py: 30, cx: 10, cy: 4 })).toEqual({ x: 2, y: 4, w: 8, h: 26 })
  })

  it('contains every point of the folder path it describes', () => {
    // The cull box has to bound what is actually PAINTED, or the culler drops
    // connectors that are on screen. A folder edge is two segments: down the
    // spine, then out to the child.
    const a = anchors('folder')
    const box = edgeBBox(a)
    const points = [
      { x: a.px, y: a.py },
      { x: a.px, y: a.cy },
      { x: a.cx, y: a.cy },
    ]
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(box.x)
      expect(p.x).toBeLessThanOrEqual(box.x + box.w)
      expect(p.y).toBeGreaterThanOrEqual(box.y)
      expect(p.y).toBeLessThanOrEqual(box.y + box.h)
    }
  })
})

describe('stackedStub', () => {
  const geo = stackGeometry(16, 48)
  const stack = { kinds: new Uint8Array(0), ...geo }

  it('hangs down from where the card’s own children will be joined, not out of its side', () => {
    const [x, y, w, h] = [100, 200, 180, 64]
    const stub = stackedStub(false, x, y, w, h, stack)
    // A real child sits one indent in, one gap down: the folder spine to it is
    // the x the mark must share.
    const spine = edgeAnchors('folder', false, false, x, y, w, h, x + geo.indent, y + h + geo.gap, w, h)
    expect(stub).toMatchObject({ x: spine.px, y: y + h, dx: 0, dy: 1 })
    expect(stackedStub(true, x, y, w, h, stack).x).toBeCloseTo(x + w - (spine.px - x))
  })

  it('keeps its dot clear of the next card in the column at any zoom', () => {
    const stub = stackedStub(false, 0, 0, 180, 64, stack)
    for (const k of [0.25, 0.5, 1, 2, 4]) {
      const len = markLength(stub.room, k)
      expect(len).toBeGreaterThanOrEqual(0)
      expect(len).toBeLessThanOrEqual(HIDDEN_STUB_PX)
      if (len > 0) expect(len + HIDDEN_DOT_PX).toBeLessThan(geo.gap * k)
    }
    expect(markLength(undefined, 0.5)).toBe(HIDDEN_STUB_PX)
  })
})
