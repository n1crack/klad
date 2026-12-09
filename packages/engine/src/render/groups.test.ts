import { describe, expect, it, vi } from 'vitest'
import { createChartEngine } from '../engine.js'
import { toWireTree } from '../worker/protocol.js'
import { normalize } from '../tree.js'
import { createCanvas2DRenderer } from './canvas2d.js'
import { createTextMeasurer } from '../text/measure.js'
import { DEFAULT_THEME, type Theme } from './theme.js'
import { toSVG, type ExportData } from './svg.js'
import { GROUP_PAD, GROUP_TITLE, type GroupHead } from '../layout/groups.js'
import type { Orientation } from '../layout/orientation.js'
import type { Frame, RenderContext2D, RenderSurface } from './renderer.js'
import type { NodeData } from '../types.js'

/** Group boxes on the canvas: the box, its title, and what meets it. */

interface Op {
  kind: 'fill' | 'stroke' | 'text' | 'dot'
  style: unknown
  alpha: number
  /** The subpaths a fill or stroke drew, in screen pixels. */
  paths: { x: number; y: number }[][]
  text?: string
  x?: number
  y?: number
  align?: string
  /** The font's on-screen scale, from the transform the text was drawn under. */
  scale?: number
  r?: number
}

/** A canvas that writes down what was painted, in order. */
function recorder(): { surface: RenderSurface; ops: Op[] } {
  const ops: Op[] = []
  let paths: { x: number; y: number }[][] = []
  let current: { x: number; y: number }[] | null = null
  let transform = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  const ctx: RenderContext2D = {
    fillStyle: undefined,
    strokeStyle: undefined,
    lineWidth: 0,
    shadowColor: undefined,
    shadowBlur: 0,
    lineCap: '',
    lineJoin: '',
    font: '',
    globalAlpha: 1,
    textBaseline: '',
    textAlign: '',
    lineDashOffset: 0,
    save() {
      stack.push(transform)
    },
    restore() {
      transform = stack.pop() ?? [1, 0, 0, 1, 0, 0]
    },
    scale() {},
    translate() {},
    rotate() {},
    setTransform(a, b, c, d, e, f) {
      transform = [a, b, c, d, e, f]
    },
    clearRect() {},
    setLineDash() {},
    beginPath() {
      paths = []
      current = null
    },
    moveTo(x, y) {
      current = [{ x, y }]
      paths.push(current)
    },
    lineTo(x, y) {
      current?.push({ x, y })
    },
    quadraticCurveTo(cx, cy, x, y) {
      current?.push({ x: cx, y: cy }, { x, y })
    },
    bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
      current?.push({ x: c1x, y: c1y }, { x: c2x, y: c2y }, { x, y })
    },
    arcTo(x1, y1, x2, y2) {
      current?.push({ x: x1, y: y1 }, { x: x2, y: y2 })
    },
    arc(x, y, r) {
      ops.push({ kind: 'dot', style: ctx.fillStyle, alpha: ctx.globalAlpha, paths: [], x, y, r })
    },
    closePath() {},
    roundRect(x, y, w, h) {
      paths.push([
        { x, y },
        { x: x + w, y: y + h },
      ])
    },
    rect(x, y, w, h) {
      paths.push([
        { x, y },
        { x: x + w, y: y + h },
      ])
    },
    fill() {
      ops.push({ kind: 'fill', style: ctx.fillStyle, alpha: ctx.globalAlpha, paths })
    },
    stroke() {
      ops.push({ kind: 'stroke', style: ctx.strokeStyle, alpha: ctx.globalAlpha, paths })
    },
    fillText(text, x, y) {
      const [a, , , d, e, f] = transform
      ops.push({
        kind: 'text',
        style: ctx.fillStyle,
        alpha: ctx.globalAlpha,
        paths: [],
        text,
        x: e! + a! * x,
        y: f! + d! * y,
        align: ctx.textAlign,
        scale: a!,
      })
    },
    measureText(text) {
      return { width: text.length * 7 }
    },
  }
  return { surface: { width: 100_000, height: 100_000, getContext: () => ctx }, ops }
}

const measurerFor = () => createTextMeasurer({ measureWidth: (t) => t.length * 7 })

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

/** ceo → d ("Design") → a, b; ceo → s. */
const DATA: NodeData[] = [
  { id: 'ceo' },
  { id: 'd', parentId: 'ceo' },
  { id: 'a', parentId: 'd' },
  { id: 'b', parentId: 'd' },
  { id: 's', parentId: 'ceo' },
]

/** A real frame out of the engine, at zoom `k` with the camera at the origin. */
function frameFor(
  titles: Record<string, GroupHead>,
  opts: {
    k?: number
    orientation?: Orientation
    rtl?: boolean
    closed?: string[]
    edgeStyle?: 'spoke' | 'folder'
  } = {},
): { frame: Frame; at: (id: string) => number; exported: () => ExportData } {
  let frame: Frame | null = null
  const engine = createChartEngine({
    resize: vi.fn(),
    draw: (f: Frame) => {
      frame = f
    },
    setTheme: vi.fn(),
    stats: { lastDrawCalls: { edgeStrokes: 0, nodes: 0, labels: 0 } },
  })
  const tree = normalize(DATA)
  const sizes = new Float64Array(tree.count * 2)
  for (let i = 0; i < tree.count; i++) {
    sizes[i * 2] = 120
    sizes[i * 2 + 1] = 40
  }
  const open = new Uint8Array(tree.count).fill(1)
  for (const id of opts.closed ?? []) open[tree.idToIndex.get(id)!] = 0
  engine.setData(
    toWireTree(tree),
    sizes,
    tree.indexToId.slice(),
    open,
    null,
    null,
    null,
    null,
    tree.indexToId.map((id) => titles[id] ?? null),
  )
  engine.setOptions({
    orientation: opts.orientation ?? 'tb',
    rtl: opts.rtl ?? false,
    ...(opts.edgeStyle === undefined ? {} : { edgeStyle: opts.edgeStyle }),
  })
  engine.setViewport(4000, 4000, 1)
  engine.setCamera({ x: 0, y: 0, k: opts.k ?? 1 })
  engine.render(0)
  const f = frame! as Frame
  return { frame: f, at: (id) => f.labels.indexOf(id), exported: () => engine.getExportData() }
}

function draw(frame: Frame, theme: Partial<Theme> = {}): Op[] {
  const { surface, ops } = recorder()
  createCanvas2DRenderer(surface, { ...DEFAULT_THEME, offscreenArrows: false, ...theme }, measurerFor).draw(
    frame,
  )
  return ops
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5

describe('group boxes on the canvas', () => {
  it('fills and strokes each group box before any connector', () => {
    const { frame } = frameFor({ d: 'Design', a: 'Team' })
    frame.groups!.alpha[1] = 0.5
    const ops = draw(frame)
    const fills = ops.filter((o) => o.kind === 'fill' && o.style === DEFAULT_THEME.groupFill)
    const strokes = ops.filter((o) => o.kind === 'stroke' && o.style === DEFAULT_THEME.groupStroke)
    expect(fills).toHaveLength(2)
    expect(strokes).toHaveLength(2)
    expect(fills.map((o) => o.alpha)).toEqual([1, 0.5])
    const firstEdge = ops.findIndex((o) => o.kind === 'stroke' && o.style === DEFAULT_THEME.edgeStroke)
    expect(firstEdge).toBeGreaterThan(-1)
    expect(ops.indexOf(strokes[1]!)).toBeLessThan(firstEdge)
    // The path is the box itself.
    const r = rectAt(frame.groups!.boxes, 0)
    const xs = fills[0]!.paths.flat().map((p) => p.x)
    const ys = fills[0]!.paths.flat().map((p) => p.y)
    expect(Math.min(...xs)).toBeCloseTo(r.x, 6)
    expect(Math.max(...xs)).toBeCloseTo(r.x + r.w, 6)
    expect(Math.min(...ys)).toBeCloseTo(r.y, 6)
    expect(Math.max(...ys)).toBeCloseTo(r.y + r.h, 6)
  })

  it('writes the title in the strip, truncated to the box', () => {
    for (const rtl of [false, true]) {
      const { frame } = frameFor({ d: 'Design' }, { rtl })
      const g = frame.groups!
      g.boxes[2] = 60
      g.titles[0] = 'Research and Development'
      const r = rectAt(g.boxes, 0)
      const title = draw(frame).find((o) => o.kind === 'text' && o.style === DEFAULT_THEME.groupTitle)!
      expect(title.text!.endsWith('…')).toBe(true)
      expect(title.text!.length * 7).toBeLessThanOrEqual(60 - 2 * GROUP_PAD)
      expect(title.y).toBeCloseTo(r.y + GROUP_PAD + GROUP_TITLE / 2, 6)
      expect(title.align).toBe(rtl ? 'right' : 'left')
      expect(title.x).toBeCloseTo(rtl ? r.x + r.w - GROUP_PAD : r.x + GROUP_PAD, 6)
    }
  })

  it('shrinks the title with the chart when zoomed out', () => {
    const { frame } = frameFor({ d: 'Design' }, { k: 0.8 })
    const title = draw(frame).find((o) => o.kind === 'text' && o.style === DEFAULT_THEME.groupTitle)!
    expect(title.text).toBe('Design')
    expect(title.scale).toBeCloseTo(0.8, 6)
  })

  it('leaves the title out when it is too small to read', () => {
    const { frame } = frameFor({ d: 'Design' }, { k: 0.3 })
    const ops = draw(frame)
    expect(ops.some((o) => o.kind === 'text' && o.style === DEFAULT_THEME.groupTitle)).toBe(false)
    expect(ops.some((o) => o.kind === 'fill' && o.style === DEFAULT_THEME.groupFill)).toBe(true)
  })

  it.each<Orientation>(['tb', 'bt', 'lr', 'rl'])(
    'ends the connector at the group box edge facing the parent (%s)',
    (orientation) => {
      const { frame } = frameFor({ d: 'Design' }, { orientation })
      const r = rectAt(frame.groups!.boxes, 0)
      const facing = {
        tb: { x: r.x + r.w / 2, y: r.y },
        bt: { x: r.x + r.w / 2, y: r.y + r.h },
        lr: { x: r.x, y: r.y + r.h / 2 },
        rl: { x: r.x + r.w, y: r.y + r.h / 2 },
      }[orientation]
      const edges = draw(frame).filter((o) => o.kind === 'stroke' && o.style === DEFAULT_THEME.edgeStroke)
      const ends = edges.flatMap((o) => o.paths.map((p) => p.at(-1)!))
      expect(ends.some((e) => near(e.x, facing.x) && near(e.y, facing.y))).toBe(true)
      // Nothing is drawn inside the box but the connectors between its own cards.
      const into = edges
        .flatMap((o) => o.paths)
        .find((p) => near(p.at(-1)!.x, facing.x) && near(p.at(-1)!.y, facing.y))!
      for (const pt of into) {
        const inside =
          pt.x > r.x + 0.5 && pt.x < r.x + r.w - 0.5 && pt.y > r.y + 0.5 && pt.y < r.y + r.h - 0.5
        expect(inside, `${pt.x},${pt.y}`).toBe(false)
      }
    },
  )

  it.each(['spoke', 'folder'] as const)('keeps a %s connector out of the group box', (edgeStyle) => {
    const { frame, at } = frameFor({ d: 'Design' }, { edgeStyle })
    const r = rectAt(frame.groups!.boxes, 0)
    const ceo = rectAt(frame.boxes, at('ceo'))
    const edges = draw(frame).filter((o) => o.kind === 'stroke' && o.style === DEFAULT_THEME.edgeStroke)
    // The one leaving the chief executive that ends nearest the group.
    const cx = r.x + r.w / 2
    const cy = r.y + r.h / 2
    const into = edges
      .flatMap((o) => o.paths)
      .filter((p) => p[0]!.y <= ceo.y + ceo.h + 0.5)
      .sort(
        (p, q) =>
          Math.hypot(p.at(-1)!.x - cx, p.at(-1)!.y - cy) - Math.hypot(q.at(-1)!.x - cx, q.at(-1)!.y - cy),
      )
    expect(into.length).toBeGreaterThan(0)
    const end = into[0]!.at(-1)!
    const onEdge =
      (near(end.y, r.y) || near(end.y, r.y + r.h) || near(end.x, r.x) || near(end.x, r.x + r.w)) &&
      end.x >= r.x - 0.5 &&
      end.x <= r.x + r.w + 0.5 &&
      end.y >= r.y - 0.5 &&
      end.y <= r.y + r.h + 0.5
    expect(onEdge, `${end.x},${end.y}`).toBe(true)
    for (const pt of into[0]!) {
      const inside = pt.x > r.x + 0.5 && pt.x < r.x + r.w - 0.5 && pt.y > r.y + 0.5 && pt.y < r.y + r.h - 0.5
      expect(inside, `${pt.x},${pt.y}`).toBe(false)
    }
  })

  it('ends a link at the card, not at the group box', () => {
    const { frame, at } = frameFor({ d: 'Design' })
    frame.links = Int32Array.from([at('s'), at('d')])
    const card = rectAt(frame.boxes, at('d'))
    const box = rectAt(frame.groups!.boxes, 0)
    const links = draw(frame).filter((o) => o.kind === 'stroke' && o.style === DEFAULT_THEME.linkStroke)
    const points = links.flatMap((o) => o.paths.flat())
    expect(points.length).toBeGreaterThan(0)
    // The end nearest the head, measured to its card.
    const gap = (p: { x: number; y: number }) =>
      Math.hypot(
        Math.max(card.x - p.x, 0, p.x - card.x - card.w),
        Math.max(card.y - p.y, 0, p.y - card.y - card.h),
      )
    const nearest = Math.min(...points.map(gap))
    expect(nearest).toBeLessThan(GROUP_PAD / 2)
    expect(box.w).toBeGreaterThan(card.w)
  })

  it.each<Orientation>(['tb', 'bt', 'lr', 'rl'])(
    'keeps a closed head’s mark inside its box (%s)',
    (orientation) => {
      const k = 0.5
      const { frame } = frameFor({ d: 'Design' }, { k, orientation, closed: ['d'] })
      const r = rectAt(frame.groups!.boxes, 0)
      const dots = draw(frame).filter((o) => o.kind === 'dot')
      expect(dots).toHaveLength(1)
      const dot = dots[0]!
      expect(dot.x! - dot.r!).toBeGreaterThanOrEqual(r.x * k - 1e-6)
      expect(dot.y! - dot.r!).toBeGreaterThanOrEqual(r.y * k - 1e-6)
      expect(dot.x! + dot.r!).toBeLessThanOrEqual((r.x + r.w) * k + 1e-6)
      expect(dot.y! + dot.r!).toBeLessThanOrEqual((r.y + r.h) * k + 1e-6)
    },
  )

  it('paints a group in its own colours, and the rest in the theme’s', () => {
    const { frame } = frameFor({
      d: { title: 'Design', fill: 'rgba(59, 130, 246, 0.12)', titleColor: '#1d4ed8' },
      a: { title: 'Team', stroke: '#16a34a' },
    })
    const ops = draw(frame)
    const styleOf = (kind: Op['kind'], style: unknown) =>
      ops.filter((o) => o.kind === kind && o.style === style)
    expect(styleOf('fill', 'rgba(59, 130, 246, 0.12)')).toHaveLength(1)
    expect(styleOf('fill', DEFAULT_THEME.groupFill)).toHaveLength(1)
    expect(styleOf('stroke', '#16a34a')).toHaveLength(1)
    expect(styleOf('stroke', DEFAULT_THEME.groupStroke)).toHaveLength(1)
    expect(styleOf('text', '#1d4ed8').map((o) => o.text)).toEqual(['Design'])
    expect(styleOf('text', DEFAULT_THEME.groupTitle).map((o) => o.text)).toEqual(['Team'])
  })

  describe('a title that stays on screen', () => {
    const SURFACE = '#fafafa'
    /** The Design group's frame with the camera moved so its box's top is `above` px above the view. */
    function scrolled(above: number, more: Partial<Frame> = {}) {
      const { frame } = frameFor({ d: 'Design' })
      const r = rectAt(frame.groups!.boxes, 0)
      Object.assign(frame, { camera: { x: 0, y: -(r.y + above), k: 1 } }, more)
      const ops = draw(frame, { surface: SURFACE })
      const title = ops.find((o) => o.kind === 'text' && o.text === 'Design')
      return { r, ops, title }
    }

    it('pins the title to the top of the view, as a chip over the cards and their names', () => {
      const { ops, title } = scrolled(40)
      expect(title!.y).toBeCloseTo(4 + GROUP_TITLE / 2, 6)
      const at = ops.indexOf(title!)
      const lastCard = ops.findLastIndex((o) => o.kind === 'fill' && o.style === DEFAULT_THEME.nodeFill)
      const lastName = ops.findLastIndex((o) => o.kind === 'text' && o.style === DEFAULT_THEME.labelColour)
      expect(lastCard).toBeGreaterThan(-1)
      expect(lastName).toBeGreaterThan(-1)
      expect(at).toBeGreaterThan(Math.max(lastCard, lastName))
      // On a chip: the page's colour, then the group's tint, then its outline.
      const chip = ops.slice(lastName + 1, at)
      expect(chip.map((o) => `${o.kind} ${String(o.style)}`)).toEqual([
        `fill ${SURFACE}`,
        `fill ${DEFAULT_THEME.groupFill}`,
        `stroke ${DEFAULT_THEME.groupStroke}`,
      ])
    })

    it('leaves a title in its strip where it was, with no chip', () => {
      const { r, ops, title } = scrolled(-10)
      // The box's top is 10px into the view.
      expect(title!.y).toBeCloseTo(10 + GROUP_PAD + GROUP_TITLE / 2, 6)
      expect(title!.x).toBeCloseTo(r.x + GROUP_PAD, 6)
      expect(ops.some((o) => o.kind === 'fill' && o.style === SURFACE)).toBe(false)
    })

    it('leaves a stuck title to the page when the cards are HTML', () => {
      expect(scrolled(40, { groupTitlesInDom: true }).title).toBeUndefined()
      // One in its strip is still the canvas's: there are no cards over it.
      expect(scrolled(-10, { groupTitlesInDom: true }).title).toBeDefined()
    })

    it('moves the title into the part of the box in view', () => {
      const { frame } = frameFor({ d: 'Design' })
      const r = rectAt(frame.groups!.boxes, 0)
      frame.camera = { x: -(r.x + 30), y: 0, k: 1 }
      const title = draw(frame).find((o) => o.kind === 'text' && o.text === 'Design')!
      expect(title.x).toBeCloseTo(GROUP_PAD, 6)
    })
  })

  it('draws nothing for a transparent group fill and stroke', () => {
    const { frame } = frameFor({ d: 'Design' })
    const clear = { groupFill: 'transparent', groupStroke: 'transparent' }
    const painted = (ops: Op[]) => ops.filter((o) => o.kind === 'fill' || o.kind === 'stroke').length
    const without = draw({ ...frame, groups: null }, clear)
    const withGroups = draw(frame, clear)
    expect(painted(withGroups)).toBe(painted(without))
  })
})

describe('group boxes in the SVG export', () => {
  /** Every `x,y` pair in the connector paths. */
  const edgePoints = (svg: string): { x: number; y: number }[] =>
    [...svg.matchAll(/<path class="e"[^>]* d="([^"]+)"/g)].flatMap((m) =>
      [...m[1]!.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((p) => ({ x: Number(p[1]), y: Number(p[2]) })),
    )

  it('exports group boxes and titles, under the connectors', () => {
    const { exported } = frameFor({ d: 'R&D', a: 'Team' })
    const data = exported()
    const svg = toSVG(data, { padding: 0 })
    const fill = DEFAULT_THEME.groupFill
    const boxes = [...svg.matchAll(/<path fill="([^"]+)" stroke="([^"]+)" d="[^"]+"\/>/g)]
    expect(boxes).toHaveLength(2)
    for (const b of boxes) {
      expect(b[1]).toBe(fill)
      expect(b[2]).toBe(DEFAULT_THEME.groupStroke)
    }
    expect(svg.indexOf(boxes[1]![0])).toBeLessThan(svg.indexOf('<path class="e"'))
    // Whole, escaped, in the strip; never cut short — see `toSVG`.
    const r = rectAt(data.groups!.boxes, 0)
    expect(svg).toContain(
      `<text class="g" x="${r.x + GROUP_PAD}" y="${r.y + GROUP_PAD + GROUP_TITLE / 2}">R&amp;D</text>`,
    )
    expect(svg).toContain('>Team</text>')
    // The connector into the head ends on the box.
    expect(edgePoints(svg).some((p) => near(p.x, r.x + r.w / 2) && near(p.y, r.y))).toBe(true)
  })

  it('cuts a long title to the box, never past it', () => {
    const data = frameFor({ d: 'Design' }).exported()
    data.groups!.boxes[2] = 80
    data.groups!.titles[0] = 'Research and Development'
    const text = /<text class="g"[^>]*>([^<]*)<\/text>/.exec(toSVG(data, { padding: 0 }))![1]!
    expect(text.endsWith('…')).toBe(true)
    // The export's own estimate: 0.55em a character at the title's 12px.
    expect(text.length * 12 * 0.55).toBeLessThanOrEqual(80 - 2 * GROUP_PAD)
  })

  it('ends a spoke at the group box in the export too', () => {
    const data = frameFor({ d: 'Design' }, { edgeStyle: 'spoke' }).exported()
    const r = rectAt(data.groups!.boxes, 0)
    const svg = toSVG({ ...data, edgeStyle: 'spoke' }, { padding: 0 })
    expect(edgePoints(svg).some((p) => near(p.x, r.x + r.w / 2) && near(p.y, r.y + r.h / 2))).toBe(false)
  })

  it('anchors the title at the box’s right under rtl', () => {
    const data = frameFor({ d: 'Design' }, { rtl: true }).exported()
    const r = rectAt(data.groups!.boxes, 0)
    expect(toSVG(data, { padding: 0 })).toContain(
      `<text class="g" text-anchor="end" x="${r.x + r.w - GROUP_PAD}" y="${r.y + GROUP_PAD + GROUP_TITLE / 2}">Design</text>`,
    )
  })

  it('exports a group’s own colours, escaped', () => {
    const svg = toSVG(
      frameFor({
        d: { title: 'Design', fill: 'rgba(59, 130, 246, 0.12)', stroke: '#3b82f6', titleColor: '"><x' },
        a: 'Team',
      }).exported(),
      { padding: 0 },
    )
    expect(svg).toContain('<path fill="rgba(59, 130, 246, 0.12)" stroke="#3b82f6" d=')
    expect(svg).toMatch(/<text class="g" fill="&quot;&gt;&lt;x"[^>]*>Design<\/text>/)
    expect(svg).toMatch(/<text class="g" x="[^>]*>Team<\/text>/)
    expect(svg).not.toContain('"><x')
  })

  it('exports nothing of groups when there are none', () => {
    const svg = toSVG(frameFor({}).exported(), { padding: 0 })
    expect(svg).not.toContain('class="g"')
    expect(svg).not.toContain(`stroke="${DEFAULT_THEME.groupStroke}"`)
  })
})
