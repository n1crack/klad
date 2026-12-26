import type { TextMeasurer } from '../text/measure.js'
import type { DrawCallStats, Frame, Renderer, RenderContext2D, RenderSurface } from './renderer.js'
import type { Theme } from './theme.js'
import { easeOutCubic } from '../viewport.js'
import {
  bezierControls,
  childEndBox,
  edgeAnchors,
  edgeShapeFor,
  edgeStyleDrawsConnectors,
  hiddenStub,
  markLength,
  railPoints,
  stackedStub,
  HIDDEN_DOT_PX,
  LINK_ARROW_END,
  LINK_ARROW_START,
  LINK_EDGE_ALPHA,
  LINK_EDGE_ARROW,
  LINK_EDGE_INSET,
  LINK_EDGE_TURN_S,
  LINK_EDGE_ROUND,
  LINK_CUBIC,
  LINK_FADED_ALPHA,
  LINK_LABEL_AT,
  LINK_LABEL_MIN_PX,
  LINK_LABEL_PAD_X,
  LINK_LABEL_PAD_Y,
  LINK_LINE,
  LINK_MOVE,
  LINK_QUAD,
  linkArrowFit,
  linkLabelPoint,
  linkRingRadius,
  linkMarks,
  linkPaths,
} from './edge-geometry.js'
import { computeNodeFills, inkOn, lift } from './palette.js'
import { isSectorVisible, labelPlacement, lineHeightOf, sectorPath } from './sector.js'
import { GROUP_PAD, GROUP_TITLE } from '../layout/groups.js'
import {
  GROUP_CHIP_INSET,
  GROUP_CHIP_PAD,
  groupTitleScale,
  placeGroupTitles,
  TITLE_IN_STRIP,
  TITLE_STUCK,
  traceGroupBox,
  type FrameGroups,
} from './groups.js'

// Re-exported from where the mark's GEOMETRY lives, so the numbers and the
// function that places them cannot drift apart — and so the engine can read
// them without importing a renderer backend. `svg.ts` imports them from here.
export { HIDDEN_DOT_PX, HIDDEN_STUB_PX } from './edge-geometry.js'

/**
 * Canvas2D backend.
 *
 * Camera units are CSS pixels throughout; `dpr` is applied once as a transform
 * on the backing store, so no call site has to remember to multiply.
 *
 * Connectors are accumulated into a single path and stroked once per frame.
 * Stroking per node is the classic way to make a 50k chart unusable, so
 * `stats.lastDrawCalls.edgeStrokes` is asserted by the tests rather than left
 * to trust.
 */
/** Reused so resetting the dash does not allocate an array per frame. */
const EMPTY_DASH: number[] = []

/** Points a curve or a bend is sampled at for the off-screen arrows, which
 * need to land on the line actually drawn. */
const CURVE_SAMPLES = 12

/** The calls that trace a connector or a link — a context's, or a
 * `pathRecorder`'s. */
type PathPen = Pick<RenderContext2D, 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'arcTo'>

/**
 * A pen that keeps the line it is given as points on `pts` instead of drawing
 * it — corners as they are, bends and curves sampled — so an off-screen arrow
 * can be put on exactly the line a context draws from the same calls.
 */
function pathRecorder(pts: number[]): PathPen {
  return {
    moveTo: (x, y) => void pts.push(x, y),
    lineTo: (x, y) => void pts.push(x, y),
    // Every bend traced here turns a right angle (see `bend` in the
    // renderer), so it is a quarter circle from the current point to (x, y)
    // round the corner (cx, cy), centred where the two legs' offsets meet.
    arcTo: (cx, cy, x, y) => {
      const sx = pts[pts.length - 2]!
      const sy = pts[pts.length - 1]!
      const ox = sx + x - cx
      const oy = sy + y - cy
      for (let q = 1; q <= CURVE_SAMPLES; q++) {
        const c = Math.cos(((q / CURVE_SAMPLES) * Math.PI) / 2)
        const s = Math.sin(((q / CURVE_SAMPLES) * Math.PI) / 2)
        pts.push(ox + (sx - ox) * c + (x - ox) * s, oy + (sy - oy) * c + (y - oy) * s)
      }
    },
    quadraticCurveTo: (cx, cy, x, y) => {
      const x0 = pts[pts.length - 2]!
      const y0 = pts[pts.length - 1]!
      for (let q = 1; q <= CURVE_SAMPLES; q++) {
        const t = q / CURVE_SAMPLES
        const u = 1 - t
        pts.push(u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y)
      }
    },
    bezierCurveTo: (c1x, c1y, c2x, c2y, x, y) => {
      const x0 = pts[pts.length - 2]!
      const y0 = pts[pts.length - 1]!
      for (let q = 1; q <= CURVE_SAMPLES; q++) {
        const t = q / CURVE_SAMPLES
        const u = 1 - t
        pts.push(
          u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
          u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y,
        )
      }
    },
  }
}

/**
 * Small arrows for a path that runs off the screen with an end out of sight:
 * one just inside the edge where it leaves, its back on the line, pointing at
 * where that end actually is — up and left, down and right — so a line
 * longer than the view says which way to go to find what it joins. `pts` is
 * the line as drawn in screen pixels, ends included — bends and curves
 * sampled (see `pathRecorder`), so the arrow sits on the line even where the
 * edge of the view cuts a rounded corner. Each arrow goes on `out` for
 * `paintOffscreenArrows` — unless one already there points the same way
 * from less than half an arrow beyond its own length: siblings sharing a
 * crossbar, or curves and spokes fanning out of one parent, would otherwise
 * stack arrows into a smudge. Where the line leaves, and its way in — four
 * numbers — goes on `tails` either way, so `clipOffArrowTails` ends a line
 * whose arrow was left out beside the one drawn too. Returns whether it
 * added any.
 */
function offscreenEndArrows(
  out: number[],
  tails: number[],
  pts: readonly number[],
  viewW: number,
  viewH: number,
  size: number,
  id: string,
  turn: (id: string, target: number) => number,
): boolean {
  const edge = LINK_EDGE_INSET
  const count = pts.length / 2
  if (count < 2) return false
  let any = false
  for (const fromEnd of [false, true]) {
    const at = (i: number): number => (fromEnd ? count - 1 - i : i) * 2
    const ex = pts[at(0)]!
    const ey = pts[at(0) + 1]!
    if (ex >= edge && ex <= viewW - edge && ey >= edge && ey <= viewH - edge) continue
    // Walking in from this end, the first point where the path comes into view.
    let x = 0
    let y = 0
    // The line's own direction there, into the view.
    let inX = 0
    let inY = 0
    let found = false
    for (let i = 0; i + 1 < count && !found; i++) {
      const ax = pts[at(i)]!
      const ay = pts[at(i) + 1]!
      const dx = pts[at(i + 1)]! - ax
      const dy = pts[at(i + 1) + 1]! - ay
      let t0 = 0
      let t1 = 1
      const clip = (dir: number, gap: number): void => {
        if (dir === 0) {
          if (gap < 0) t1 = -1
        } else if (dir < 0) t0 = Math.max(t0, gap / dir)
        else t1 = Math.min(t1, gap / dir)
      }
      clip(-dx, ax - edge)
      clip(dx, viewW - edge - ax)
      clip(-dy, ay - edge)
      clip(dy, viewH - edge - ay)
      if (t0 <= t1) {
        x = ax + dx * t0
        y = ay + dy * t0
        const d = Math.hypot(dx, dy)
        inX = dx / d
        inY = dy / d
        found = true
      }
    }
    if (!found) continue
    // One of eight ways, not the true bearing: a far end is nearly level with
    // the edge, and the true bearing would hide whether it is up or down —
    // the one thing this arrow is for.
    const sx = Math.abs(ex - x) < 1 ? 0 : Math.sign(ex - x)
    const sy = Math.abs(ey - y) < 1 ? 0 : Math.sign(ey - y)
    if (sx === 0 && sy === 0) continue
    // Turned towards that way rather than snapped to it — see `turn` — so an
    // end passed while panning swings round instead of flipping.
    const angle = turn(`${id}${fromEnd ? '>' : '<'}`, Math.atan2(sy, sx))
    const ux = Math.cos(angle)
    const uy = Math.sin(angle)
    // Its back on the line, one arrow's length in from the edge, and its head
    // out the way it points — so one pointing down hangs below the line and
    // one pointing up stands above it, rather than the other way round.
    const length = size * 2
    const tx = x + inX * length + ux * length
    const ty = y + inY * length + uy * length
    tails.push(x, y, inX, inY)
    let crowded = false
    for (let q = 0; q < out.length && !crowded; q += 8) {
      crowded =
        Math.hypot(out[q]! - tx, out[q + 1]! - ty) < length * 1.5 && out[q + 2]! * ux + out[q + 3]! * uy > 0.9
    }
    if (crowded) continue
    // A navigation arrow: a filled head with a notch in its back, its
    // corners softened by the round-joined stroke the caller adds.
    out.push(tx, ty, ux, uy, x, y, inX, inY)
    any = true
  }
  return any
}

/**
 * Keeps whatever is drawn next off the stretch of each arrow's line from the
 * edge of the view to the arrow's back — `tails` from `offscreenEndArrows` — so
 * the line runs into its arrow and ends there rather than on past it. A clip,
 * not an erase: what is already under that stretch (a group's or a team's
 * box, a card) stays as it is. An erase cut a hole through those, and the
 * page showed through it as a pale line in front of the arrow.
 *
 * One clip per arrow, each the view minus that stretch: clips intersect, so
 * together they leave out every stretch, overlapping ones included — one path
 * of them all under `evenodd` would put back where two overlap. Returns
 * whether it clipped, so the caller knows to `restore()`.
 */
function clipOffArrowTails(
  ctx: RenderContext2D,
  tails: readonly number[],
  size: number,
  lineWidth: number,
  viewW: number,
  viewH: number,
): boolean {
  if (tails.length === 0 || ctx.clip === undefined) return false
  ctx.save()
  const length = size * 2
  // From past the view's edge to the arrow's back, a little wider than the line.
  const back = LINK_EDGE_INSET + lineWidth * 2
  const half = lineWidth / 2 + 1
  for (let q = 0; q < tails.length; q += 4) {
    const x = tails[q]!
    const y = tails[q + 1]!
    const inX = tails[q + 2]!
    const inY = tails[q + 3]!
    const ax = x - inX * back
    const ay = y - inY * back
    const bx = x + inX * length
    const by = y + inY * length
    ctx.beginPath()
    ctx.rect(-viewW, -viewH, viewW * 3, viewH * 3)
    ctx.moveTo(ax - inY * half, ay + inX * half)
    ctx.lineTo(bx - inY * half, by + inX * half)
    ctx.lineTo(bx + inY * half, by - inX * half)
    ctx.lineTo(ax + inY * half, ay - inX * half)
    ctx.closePath()
    ctx.clip('evenodd')
  }
  return true
}

/** Paints the arrows `offscreenEndArrows` collected — `out`, eight numbers each. */
function paintOffscreenArrows(
  ctx: RenderContext2D,
  out: readonly number[],
  size: number,
  lineWidth: number,
  colour: string,
  alpha: number,
): void {
  const length = size * 2
  const shapes = (): void => {
    ctx.beginPath()
    for (let q = 0; q < out.length; q += 8) {
      const tx = out[q]!
      const ty = out[q + 1]!
      const ux = out[q + 2]!
      const uy = out[q + 3]!
      const bx = tx - ux * length
      const by = ty - uy * length
      ctx.moveTo(tx, ty)
      ctx.lineTo(bx - uy * size, by + ux * size)
      ctx.lineTo(tx - ux * size * 1.4, ty - uy * size * 1.4)
      ctx.lineTo(bx + uy * size, by - ux * size)
      ctx.closePath()
    }
  }
  ctx.lineJoin = 'round'
  shapes()
  ctx.globalAlpha = alpha
  ctx.fillStyle = colour
  ctx.strokeStyle = colour
  ctx.lineWidth = LINK_EDGE_ROUND
  ctx.fill()
  ctx.stroke()
}

export function createCanvas2DRenderer(
  surface: RenderSurface,
  initialTheme: Theme,
  measurerFor: (font: string) => TextMeasurer,
): Renderer {
  const ctx = surface.getContext('2d')
  if (ctx === null) throw new Error('Klad: 2D canvas context unavailable')

  // Mutable so `setTheme` can swap it in place — every reference to `theme.*`
  // below is a closure over this binding, so reassigning it here is picked up
  // by the very next `draw()` call with no other change needed. The text
  // measurer is deliberately NOT rebuilt on a theme change: `measurerFor` is
  // only ever consulted for `labelFont`, which stays fixed at construction —
  // `setTheme` is documented as paint-only, and font metrics recompute is a
  // relayout-adjacent cost this call is not meant to pay.
  let theme = initialTheme
  const measurer = measurerFor(theme.labelFont)
  /** For group titles, made on first use and again if the theme's font changes. */
  let groupMeasurer: TextMeasurer | null = null
  let groupMeasurerFont = ''
  /** Per group, where its title goes this frame — see `placeGroupTitles`. Reused. */
  let groupTitleAt: Float64Array | null = null
  /**
   * One group title at its place this frame: in its strip as plain text, or,
   * stuck over the cards, on a chip of the page's colour tinted like its box.
   * Sized like a link label — shrinks with the chart — and cut to its room.
   */
  const drawGroupTitle = (
    groups: FrameGroups,
    s: number,
    at: Float64Array,
    scale: number,
    rtl: boolean,
    chip: boolean,
  ): void => {
    const style = groups.styles[s] ?? null
    const colour = style?.titleColor ?? theme.groupTitle
    if (colour === 'transparent') return
    const o = s * 4
    const text = groupMeasurer!.truncate(groups.titles[s] ?? '', Math.max(0, (at[o + 1]! - at[o]!) / scale))
    if (text === '') return
    const tx = rtl ? at[o + 1]! : at[o]!
    const ty = at[o + 2]!
    ctx.save()
    ctx.globalAlpha = groups.alpha[s] ?? 1
    ctx.font = theme.groupTitleFont
    ctx.textAlign = rtl ? 'right' : 'left'
    ctx.textBaseline = 'middle'
    ctx.setTransform(
      devicePixelRatio * scale,
      0,
      0,
      devicePixelRatio * scale,
      tx * devicePixelRatio,
      ty * devicePixelRatio,
    )
    if (chip) {
      const w = ctx.measureText(text).width + GROUP_CHIP_PAD * 2
      const h = GROUP_TITLE - GROUP_CHIP_INSET * 2
      ctx.beginPath()
      ctx.roundRect(rtl ? GROUP_CHIP_PAD - w : -GROUP_CHIP_PAD, -h / 2, w, h, h / 2)
      ctx.fillStyle = theme.surface
      ctx.fill()
      const fill = style?.fill ?? theme.groupFill
      const stroke = style?.stroke ?? theme.groupStroke
      if (fill !== 'transparent') {
        ctx.fillStyle = fill
        ctx.fill()
      }
      if (stroke !== 'transparent') {
        ctx.lineWidth = 1 / scale
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
    }
    ctx.fillStyle = colour
    ctx.fillText(text, 0, 0)
    ctx.restore()
  }
  /** Scratch for the end of a connector into a group head — see `childEndBox`. */
  const childEnd = new Float64Array(4)
  let devicePixelRatio = 1
  /** Each off-screen arrow's angle as last drawn, by connector and end, and
   * the frame time it was drawn at — see `turnArrow`. */
  let arrowAngles = new Map<string, number>()
  let arrowAnglesNext = new Map<string, number>()
  let arrowAnglesAt = -1

  const stats = { lastDrawCalls: { edgeStrokes: 0, nodes: 0, labels: 0 } as DrawCallStats }

  /**
   * Every dot of a `step`-spaced grid over a `w`×`h` area, starting at
   * (`x0`, `y0`), as ONE path and ONE fill. A fill per dot was the single most
   * expensive thing on a zoomed-out frame: between the fade (5px) and a
   * comfortable spacing there are tens of thousands of dots on a desktop
   * canvas, and as many separate fill calls took a drag from 7ms a frame to
   * past 35ms. Below ~2px across a dot is a square — a circle that small
   * rasterises to the same few antialiased pixels, and a rect is four points
   * where an arc is a curve to flatten.
   */
  const fillDots = (
    target: RenderContext2D,
    step: number,
    radius: number,
    x0: number,
    y0: number,
    w: number,
    h: number,
  ): void => {
    target.fillStyle = theme.gridDot
    target.beginPath()
    if (radius < 1.25) {
      const d = radius * 2
      for (let x = x0; x < w; x += step) {
        for (let y = y0; y < h; y += step) target.rect(x - radius, y - radius, d, d)
      }
    } else {
      for (let x = x0; x < w; x += step) {
        for (let y = y0; y < h; y += step) {
          target.moveTo(x + radius, y)
          target.arc(x, y, radius, 0, Math.PI * 2, false)
        }
      }
    }
    target.fill()
  }

  /**
   * The grid, as a bitmap: drawn once, then blitted at the pan offset.
   *
   * A pan does not change the grid, only where it sits — so redrawing tens of
   * thousands of dots on every frame of a drag was work spent producing the
   * same picture shifted by a few pixels. The tile covers the canvas plus one
   * period each way, so any offset within a period still covers it; it is
   * rebuilt when the spacing, dot size, colour, canvas size or pixel ratio
   * change. While those change every frame — a zoom in progress — building a
   * tile only to throw it away would cost more than drawing the dots, so the
   * tile is only made once the same grid is asked for two frames running.
   */
  let gridTile: { key: string; canvas: RenderSurface; w: number; h: number } | null = null
  let lastGridKey = ''
  // Looked up off `globalThis` and typed structurally: this module is built
  // without the DOM lib so that it can run in a worker, where OffscreenCanvas
  // exists but the DOM's declaration of it does not.
  const Bitmap = (globalThis as { OffscreenCanvas?: new (width: number, height: number) => RenderSurface })
    .OffscreenCanvas
  const canCacheGrid = Bitmap !== undefined && typeof ctx.drawImage === 'function'
  const drawGrid = (step: number, radius: number, w: number, h: number, camX: number, camY: number): void => {
    // The offset of the first dot, in [-step, 0): JavaScript's `%` keeps the
    // sign of a negative camera position, so it is folded back into range.
    const ox = (((camX % step) + step) % step) - step
    const oy = (((camY % step) + step) % step) - step
    const key = `${step}|${radius}|${theme.gridDot}|${w}|${h}|${devicePixelRatio}`
    const stable = key === lastGridKey
    lastGridKey = key
    if (!canCacheGrid || !stable) {
      fillDots(ctx, step, radius, ox, oy, w, h)
      return
    }
    if (gridTile === null || gridTile.key !== key) {
      const tw = w + step
      const th = h + step
      const canvas = new Bitmap!(Math.ceil(tw * devicePixelRatio), Math.ceil(th * devicePixelRatio))
      const tile = canvas.getContext('2d')
      if (tile === null) {
        fillDots(ctx, step, radius, ox, oy, w, h)
        return
      }
      tile.scale(devicePixelRatio, devicePixelRatio)
      // Dots at (step, step) onwards, so the blit at an offset in [-step, 0)
      // puts the first one exactly where `fillDots` would have.
      fillDots(tile, step, radius, step, step, tw + step, th + step)
      gridTile = { key, canvas, w: canvas.width / devicePixelRatio, h: canvas.height / devicePixelRatio }
    }
    // Snapped to a device pixel, so the blit is a straight copy rather than a
    // resample that would soften one-pixel dots.
    const dx = Math.round((ox - step) * devicePixelRatio) / devicePixelRatio
    const dy = Math.round((oy - step) * devicePixelRatio) / devicePixelRatio
    ctx.drawImage!(gridTile.canvas, dx, dy, gridTile.w, gridTile.h)
  }

  /**
   * Branch colours, derived from the frame's branch structure and the current
   * theme, and held until either changes.
   *
   * The memo key is the `branchOf` array's IDENTITY plus the theme object's,
   * not their contents: the engine allocates a fresh `branchOf` per relayout
   * and `resolveTheme` a fresh theme per `setTheme`, so identity changes
   * exactly when the answer does. That makes the steady state — the same
   * layout, the same theme, sixty frames a second — a single reference
   * comparison, while a relayout or a theme swap recomputes on the next frame
   * with no explicit invalidation to forget.
   */
  let fillCache: { branchOf: Int32Array; theme: Theme; fills: readonly string[] } | null = null
  const branchFills = (
    branchOf: Int32Array,
    branchDepth: Int32Array,
    branchShift: Float32Array | null,
  ): readonly string[] => {
    if (fillCache !== null && fillCache.branchOf === branchOf && fillCache.theme === theme) {
      return fillCache.fills
    }
    const fills = computeNodeFills(
      branchOf.length,
      branchOf,
      branchDepth,
      theme.palette,
      theme.paletteOther,
      theme.hubFill,
      branchShift,
      theme.paletteDrift,
    )
    fillCache = { branchOf, theme, fills }
    return fills
  }

  /**
   * An elbow is three axis-aligned segments meeting at two bends: `seg0`
   * (leaving the parent) and `seg2` (entering the child) each touch exactly
   * ONE bend, but `segMid` (the crossbar) touches BOTH — so a naive
   * per-corner clamp (`radius <= seg0`, `radius <= seg2`) is not enough on
   * its own: if both bends round INTO `segMid` from opposite ends, the two
   * arcs overshoot and cross exactly when `segMid < 2 * radius`. Halving the
   * `segMid` budget between the two corners (`segMid / 2`) is what prevents
   * that — see `svg.ts`'s `clampEdgeCornerRadius`, which this must match
   * exactly, since the export's whole promise is to look like the canvas.
   */
  /**
   * How far apart, in screen pixels, a child and its parent can sit across the
   * growth axis and still be joined by a single straight line.
   *
   * The elbow for a child exactly in line with its parent is three segments
   * on one line with two corner points in the middle of it. Chrome's GPU
   * canvas strokes that with round joins at the doubled-back corner and leaves
   * a sliver of the line a couple of pixels beside it — the connector looked
   * split in two, or doubled. Drawn as one segment there is nothing to join.
   * Under half a pixel the bend could not be seen anyway.
   */
  const ALIGNED = 0.5

  function clampEdgeCornerRadius(seg0: number, segMid: number, seg2: number, radius: number): number {
    if (radius <= 0) return 0
    const limit = Math.min(seg0, seg2, segMid / 2)
    return radius < limit ? radius : limit
  }

  const resize = (width: number, height: number, dpr: number): void => {
    devicePixelRatio = dpr
    surface.width = Math.round(width * dpr)
    surface.height = Math.round(height * dpr)
  }

  const draw = (frame: Frame): void => {
    const calls: DrawCallStats = { edgeStrokes: 0, nodes: 0, labels: 0 }

    // An off-screen arrow eases towards its new way, the short way round,
    // from the angle it was last drawn at; one not drawn last frame starts
    // where it points. Only this frame's arrows are carried to the next.
    const now = frame.edgeFlowSeconds
    const step = arrowAnglesAt < 0 ? 1 : 1 - Math.exp(-Math.max(0, now - arrowAnglesAt) / LINK_EDGE_TURN_S)
    arrowAnglesAt = now
    ;[arrowAngles, arrowAnglesNext] = [arrowAnglesNext, arrowAngles]
    arrowAnglesNext.clear()
    const turnArrow = (id: string, target: number): number => {
      const was = arrowAngles.get(id)
      let angle = target
      if (was !== undefined) {
        const diff = Math.atan2(Math.sin(target - was), Math.cos(target - was))
        angle = Math.abs(diff) < 0.01 ? target : was + diff * step
      }
      arrowAnglesNext.set(id, angle)
      return angle
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, surface.width, surface.height)
    ctx.save()
    ctx.scale(devicePixelRatio, devicePixelRatio)

    const { boxes, parent, visible, visibleCount, edges, edgeCount, camera } = frame
    const k = camera.k

    // The dot grid, before anything else — see `Theme.gridDot`. Drawn from the
    // camera this frame was rendered with, so it cannot lag the diagram the
    // way a CSS background does. Bounded by the viewport, not by the chart:
    // the loop runs once per dot ON SCREEN, and the spacing is clamped so a
    // camera zoomed far out cannot ask for a million of them.
    if (theme.gridDot !== 'transparent' && theme.gridSpacing > 0) {
      const step = theme.gridSpacing * k
      // Faded out across the last stretch rather than cut off at a threshold:
      // a grid that switches off between one zoom step and the next flashes,
      // which is worse than the crowding it was avoiding. Gone by 5px, whole
      // by 11px, and the loop is skipped entirely once there is nothing left
      // to see.
      const strength = Math.min(1, Math.max(0, (step - 5) / 6))
      if (strength > 0) {
        const w = surface.width / devicePixelRatio
        const h = surface.height / devicePixelRatio
        const radius = Math.max(0.5, theme.gridDotSize * Math.min(1, k))
        ctx.globalAlpha = strength
        drawGrid(step, radius, w, h, camera.x, camera.y)
        ctx.globalAlpha = 1
      }
    }

    // Group boxes, outer before inner, under everything but the grid: a box
    // is behind its cards and the connectors that run between them.
    const groups = frame.sectors == null ? (frame.groups ?? null) : null
    // Where each title goes, for this pass and the stuck ones' pass near the end.
    let titleAt: Float64Array | null = null
    let titleScale = 1
    if (groups !== null && groups.count > 0) {
      titleScale = groupTitleScale(k, theme.groupTitleFont)
      const drawTitle = titleScale > 0
      if (drawTitle && (groupMeasurer === null || groupMeasurerFont !== theme.groupTitleFont)) {
        groupMeasurer = measurerFor(theme.groupTitleFont)
        groupMeasurerFont = theme.groupTitleFont
      }
      titleAt = drawTitle
        ? (groupTitleAt = placeGroupTitles(
            groups,
            camera,
            surface.width / devicePixelRatio,
            surface.height / devicePixelRatio,
            groupTitleAt,
          ))
        : null
      const radius = (theme.cornerRadius + GROUP_PAD) * k
      ctx.lineWidth = 1
      for (let s = 0; s < groups.count; s++) {
        const o = s * 4
        const x = groups.boxes[o]!
        const y = groups.boxes[o + 1]!
        const w = groups.boxes[o + 2]!
        const h = groups.boxes[o + 3]!
        ctx.globalAlpha = groups.alpha[s] ?? 1
        const style = groups.styles[s] ?? null
        const fill = style?.fill ?? theme.groupFill
        const stroke = style?.stroke ?? theme.groupStroke
        if (fill !== 'transparent' || stroke !== 'transparent') {
          ctx.beginPath()
          traceGroupBox(
            ctx,
            x * k + camera.x,
            y * k + camera.y,
            (x + w) * k + camera.x,
            (y + h) * k + camera.y,
            radius,
          )
          if (fill !== 'transparent') {
            ctx.fillStyle = fill
            ctx.fill()
          }
          if (stroke !== 'transparent') {
            ctx.strokeStyle = stroke
            ctx.stroke()
          }
        }
        // In its strip, no card is over it; a stuck one waits for the cards.
        if (titleAt !== null && titleAt[o + 3] === TITLE_IN_STRIP)
          drawGroupTitle(groups, s, titleAt, titleScale, frame.rtl, false)
      }
      ctx.globalAlpha = 1
    }

    // Connectors are drawn as one path per colour, so their ends and bends are
    // set once here: round, because a slot-cornered elbow arriving at a port
    // reads as cut off with the default butt cap.
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    // Edges first so nodes paint over the joins. Walks `edges`/`edgeCount`,
    // an INDEPENDENT index from `visible`/`visibleCount` — a connector can
    // cross the viewport while neither of its endpoints' own boxes does (see
    // engine.ts's `buildEdgeIndex`), so the set of connectors to draw is not
    // derivable from the set of visible nodes.
    // World units, scaled by `k` exactly like the node corner radius below —
    // same reasoning: coordinates reaching `ctx` here are already converted
    // to screen space (`world * k + camera.xy`), so a radius traveling
    // alongside them must be scaled the same way to stay proportionate at
    // any zoom. Zeroed at the `block` tier for the same perf reason as the
    // node radius: at extreme zoom-out a 50k chart can have thousands of
    // edges on screen, and the roundRect-vs-rect saving there has a direct
    // analogue here (`quadraticCurveTo` calls vs plain `lineTo`) that isn't
    // worth paying at a zoom level where the rounding is imperceptible.
    const edgeRadius = frame.tier === 'block' ? 0 : theme.edgeCornerRadius * k

    /**
     * Appends one connector's elbow to the CURRENT path. Split out so the
     * edges can be drawn in two passes without the geometry existing twice:
     * ordinary edges in one path, highlighted ones in another. A path can
     * carry only one stroke style, so two colours means two passes — but the
     * elbow maths must stay a single definition, since it also has to keep
     * matching `buildEdgeIndex`'s cull boxes in engine.ts exactly.
     */
    /**
     * One rounded bend of an elbow: from the current point, around the corner
     * at `(cornerX, cornerY)`, ending at `(x, y)` — `r` from the corner along
     * the next leg.
     *
     * An arc, where the context has one. Chrome's GPU canvas strokes a
     * quadratic bend leaving a sliver of the line a pixel or two beside the
     * straight leg it turns out of — on a parent with a child directly below
     * it, the connector looked split, or doubled, just under the bend. A
     * circular arc does not do it, and it is also the truer quarter-circle.
     * The quadratic stays as the fallback for a context without `arcTo`.
     */
    const bend = (to: PathPen, cornerX: number, cornerY: number, x: number, y: number, r: number): void => {
      if (to.arcTo !== undefined) to.arcTo(cornerX, cornerY, x, y, r)
      else to.quadraticCurveTo(cornerX, cornerY, x, y)
    }

    /**
     * The connectors that run dead straight from a parent to the child under
     * it, held back from the path being traced and stroked as a path of their
     * own once it is done — see `strokeStraight`.
     *
     * In the same path they share their first stretch with every sibling's
     * trunk, which leaves the parent on exactly the same line, and run on past
     * the point where those trunks turn away. Chrome's GPU rasteriser strokes
     * that one segment as a hollow outline — two hairlines with nothing
     * between them, below the fork — at 1x and at the fractional positions a
     * pan produces. Apart, each path is drawn whole. Reproduced in isolation:
     * the same three connectors in one path break, in two paths do not.
     */
    const straight: number[] = []

    /** Strokes the segments `straight` held back, in the style already set
     * for the path they were left out of, halo included when it has one. */
    const strokeStraight = (glowColour: string | null): void => {
      if (straight.length === 0) return
      ctx.beginPath()
      for (let s = 0; s < straight.length; s += 4) {
        ctx.moveTo(straight[s]!, straight[s + 1]!)
        ctx.lineTo(straight[s + 2]!, straight[s + 3]!)
      }
      straight.length = 0
      if (glowColour !== null) {
        ctx.shadowColor = glowColour
        ctx.shadowBlur = theme.edgeHighlightGlow
        ctx.stroke()
        ctx.shadowBlur = 0
        ctx.shadowColor = 'transparent'
        calls.edgeStrokes += 1
      }
      ctx.stroke()
      calls.edgeStrokes += 1
    }

    /**
     * A rail (see `EdgeShape`), already in screen space: straight runs, each
     * corner rounded like an elbow's — never by more than half of either run
     * meeting it, so two bends close together cannot overlap. A corner whose
     * runs carry on in the same direction is no corner and is skipped, which
     * is the trunk of a column straight under its parent.
     */
    const traceRail = (pts: number[], to: PathPen): void => {
      // Drop repeated points: a zero-length run has no direction to bend from.
      const xs: number[] = []
      const ys: number[] = []
      for (let q = 0; q + 1 < pts.length; q += 2) {
        const x = pts[q]!
        const y = pts[q + 1]!
        const last = xs.length - 1
        if (last >= 0 && Math.abs(xs[last]! - x) < 1e-6 && Math.abs(ys[last]! - y) < 1e-6) continue
        xs.push(x)
        ys.push(y)
      }
      if (xs.length < 2) return
      to.moveTo(xs[0]!, ys[0]!)
      for (let q = 1; q < xs.length - 1; q++) {
        const inX = xs[q]! - xs[q - 1]!
        const inY = ys[q]! - ys[q - 1]!
        const outX = xs[q + 1]! - xs[q]!
        const outY = ys[q + 1]! - ys[q]!
        const inLen = Math.hypot(inX, inY)
        const outLen = Math.hypot(outX, outY)
        if (Math.abs(inX * outY - inY * outX) < 1e-6) continue
        const r = Math.min(edgeRadius, inLen / 2, outLen / 2)
        if (r <= 0) {
          to.lineTo(xs[q]!, ys[q]!)
          continue
        }
        to.lineTo(xs[q]! - (inX / inLen) * r, ys[q]! - (inY / inLen) * r)
        bend(to, xs[q]!, ys[q]!, xs[q]! + (outX / outLen) * r, ys[q]! + (outY / outLen) * r, r)
      }
      to.lineTo(xs[xs.length - 1]!, ys[ys.length - 1]!)
    }

    const traceEdge = (i: number, p: number, to: PathPen = ctx): void => {
      const po = p * 4
      const style = edgeShapeFor(frame.edgeStyle, frame.stack, i)
      // A connector into a group head ends at the group's box.
      const toBox = childEndBox(childEnd, boxes, i, frame.groups)
      const c = childEnd
      // Anchors from the shared source (`edge-geometry.ts`), so the drawn
      // path, the engine's cull box and the SVG export cannot disagree about
      // where a connector starts and ends.
      const a = edgeAnchors(
        style,
        frame.horizontal,
        frame.rtl,
        boxes[po]!,
        boxes[po + 1]!,
        boxes[po + 2]!,
        boxes[po + 3]!,
        c[0]!,
        c[1]!,
        c[2]!,
        c[3]!,
        toBox,
      )
      if (style !== 'tiered') {
        if (style === 'rail') {
          const pts = railPoints(a, frame.stack!, frame.rtl)
          for (let q = 0; q + 1 < pts.length; q += 2) {
            pts[q] = pts[q]! * k + camera.x
            pts[q + 1] = pts[q + 1]! * k + camera.y
          }
          traceRail(pts, to)
          return
        }
        const px = a.px * k + camera.x
        const py = a.py * k + camera.y
        const cx = a.cx * k + camera.x
        const cy = a.cy * k + camera.y
        to.moveTo(px, py)
        if (style === 'bezier') {
          // Control points from the shared source, for the same reason the
          // anchors are: the SVG export draws this curve too, and the two
          // have to be the same curve.
          const c = bezierControls(a, frame.horizontal)
          to.bezierCurveTo(
            c.c1x * k + camera.x,
            c.c1y * k + camera.y,
            c.c2x * k + camera.x,
            c.c2y * k + camera.y,
            cx,
            cy,
          )
        } else if (style === 'spoke') {
          // Centre to centre, straight: the shortest path between the two
          // nodes, with nothing gained by bending it.
          to.lineTo(cx, cy)
        } else {
          // 'folder': straight down the gutter under the parent, then a short
          // stub into the child's leading edge — the guide line of every file
          // explorer. Deliberately NOT routed around intervening rows: the
          // spine passing behind a sibling's row is what makes a run of
          // children read as one group.
          // One bend, not two, so `clampEdgeCornerRadius`'s crossbar rule
          // doesn't apply: the limit is just the shorter of the two legs
          // meeting at it.
          const r = Math.min(edgeRadius, Math.abs(cy - py), Math.abs(cx - px))
          if (r <= 0) {
            to.lineTo(px, cy)
            to.lineTo(cx, cy)
          } else {
            const dirDown = cy > py ? 1 : -1
            const dirOut = cx > px ? 1 : -1
            to.lineTo(px, cy - dirDown * r)
            bend(to, px, cy, px + dirOut * r, cy, r)
            to.lineTo(cx, cy)
          }
        }
        return
      }
      {
        const px = a.px * k + camera.x
        const py = a.py * k + camera.y
        const cx = a.cx * k + camera.x
        const cy = a.cy * k + camera.y
        if (frame.horizontal) {
          // Growth axis is x: split on x.
          const midX = (px + cx) / 2
          const r =
            edgeRadius > 0
              ? clampEdgeCornerRadius(Math.abs(midX - px), Math.abs(cy - py), Math.abs(cx - midX), edgeRadius)
              : 0
          if (Math.abs(cy - py) < ALIGNED) {
            // In line with its parent: one straight segment, stroked on its
            // own — see `straight`.
            if (to === ctx) straight.push(px, py, cx, cy)
            else {
              to.moveTo(px, py)
              to.lineTo(cx, cy)
            }
            return
          }
          to.moveTo(px, py)
          if (r <= 0) {
            to.lineTo(midX, py)
            to.lineTo(midX, cy)
            to.lineTo(cx, cy)
          } else {
            const dir0 = midX > px ? 1 : -1
            const dirMid = cy > py ? 1 : -1
            const dir2 = cx > midX ? 1 : -1
            to.lineTo(midX - dir0 * r, py)
            bend(to, midX, py, midX, py + dirMid * r, r)
            to.lineTo(midX, cy - dirMid * r)
            bend(to, midX, cy, midX + dir2 * r, cy, r)
            to.lineTo(cx, cy)
          }
        } else {
          const midY = (py + cy) / 2
          const r =
            edgeRadius > 0
              ? clampEdgeCornerRadius(Math.abs(midY - py), Math.abs(cx - px), Math.abs(cy - midY), edgeRadius)
              : 0
          if (Math.abs(cx - px) < ALIGNED) {
            // Straight below its parent: one straight segment, stroked on its
            // own — see `straight`.
            if (to === ctx) straight.push(px, py, cx, cy)
            else {
              to.moveTo(px, py)
              to.lineTo(cx, cy)
            }
            return
          }
          to.moveTo(px, py)
          if (r <= 0) {
            to.lineTo(px, midY)
            to.lineTo(cx, midY)
            to.lineTo(cx, cy)
          } else {
            const dir0 = midY > py ? 1 : -1
            const dirMid = cx > px ? 1 : -1
            const dir2 = cy > midY ? 1 : -1
            to.lineTo(px, midY - dir0 * r)
            bend(to, px, midY, px + dirMid * r, midY, r)
            to.lineTo(cx - dirMid * r, midY)
            bend(to, cx, midY, cx, midY + dir2 * r, r)
            to.lineTo(cx, cy)
          }
        }
      }
    }

    /**
     * An edge counts as highlighted when BOTH of its endpoints are. For the
     * motivating case — "show me the way to this node", where the caller
     * highlights the root-to-node chain — that is exactly the edges along the
     * path and nothing else: consecutive nodes in a path are parent and
     * child, while a highlighted node's other children are not themselves
     * highlighted, so their edges stay ordinary. It also degrades sensibly
     * for any other highlight set (a search result's scattered nodes light up
     * on their own, with no stray connector implying a relationship between
     * them).
     */
    const highlight = frame.highlight
    const edgeLit = (i: number, p: number): boolean =>
      highlight !== null && highlight[i] === 1 && highlight[p] === 1

    /**
     * How strongly the lit pass paints — the fade in and out (see
     * `Frame.highlightAlpha`).
     *
     * While it is under 1 the ORDINARY pass keeps drawing those edges too, and
     * the lit pass lays over them. Skipping them there, as this did, meant a
     * route being lit had nothing under it but its own half-drawn self: the
     * line dimmed towards nothing and then popped back at full weight, which
     * is the opposite of a fade.
     */
    const litAlpha = Math.min(1, Math.max(0, frame.highlightAlpha))

    const unlitFill = frame.tier === 'block' ? theme.blockFill : theme.nodeFill

    // Per-node branch colour, where the layout asked for one. Still loses to
    // highlight and selection: those mean "the chart is answering you", and an
    // ambient branch colour must not drown out an answer. Resolved up here,
    // above the connectors, because `edgeBranchColours` paints each of those
    // in the colour of the node it leads to.
    const fills =
      frame.branchOf !== null && frame.branchDepth !== null && frame.tier !== 'block'
        ? branchFills(frame.branchOf, frame.branchDepth, frame.branchShift ?? null)
        : null
    // Nodes may opt out of the branch colours the connectors are using — see
    // `Theme.nodeBranchColours`. `fills` stays whole for the edge passes.
    const nodeFills = theme.nodeBranchColours ? fills : null
    const fillFor = (i: number): string => (nodeFills !== null ? (nodeFills[i] ?? unlitFill) : unlitFill)

    if (edgeCount > 0) {
      // A connector that runs off the screen with its parent or child out of
      // sight gets the same arrow a link does, at the edge, pointing at
      // where that node is — see `offscreenEndArrows`. Not at the block
      // tier: zoomed out that far, the chart is all on screen anyway. Found
      // before the lines are drawn, so they can be kept off the stretch in
      // front of each — see `clipOffArrowTails` — and painted after them.
      const edgeArrows: number[] = []
      const edgeTails: number[] = []
      const edgeArrowSize = LINK_EDGE_ARROW + theme.edgeWidth * 0.5
      let edgeArrowsClipped = false
      if (theme.offscreenArrows && frame.tier !== 'block' && edgeStyleDrawsConnectors(frame.edgeStyle)) {
        const viewW = surface.width / devicePixelRatio
        const viewH = surface.height / devicePixelRatio
        const pts: number[] = []
        const recorder = pathRecorder(pts)
        for (let n = 0; n < edgeCount; n++) {
          const i = edges[n]!
          const p = parent[i]!
          if (p === -1) continue
          // The line exactly as `traceEdge` draws it — bends and curves
          // included — so the arrow sits on it.
          pts.length = 0
          traceEdge(i, p, recorder)
          offscreenEndArrows(edgeArrows, edgeTails, pts, viewW, viewH, edgeArrowSize, `e${i}`, turnArrow)
        }
        edgeArrowsClipped = clipOffArrowTails(ctx, edgeTails, edgeArrowSize, theme.edgeWidth, viewW, viewH)
      }

      // Pass 1: everything not on a highlighted path. When nothing is
      // highlighted at all — the whole steady state — the `edgeLit` test is a
      // null check and this is the single pass it always was.
      ctx.lineWidth = theme.edgeWidth
      // A connector into an arriving node fades with it — see `Frame.edgeAlpha`.
      // Rounded into a handful of buckets: every fading edge in a transition
      // shares one alpha, so this is two groups in practice, not one per edge.
      const edgeAlpha = frame.edgeAlpha
      const alphaOfEdge = (n: number): number =>
        edgeAlpha === null ? 1 : Math.round(Math.min(1, Math.max(0, edgeAlpha[n]!)) * 20) / 20
      if (fills !== null && theme.edgeBranchColours) {
        // One path per COLOUR, not per edge: a chart has as many connector
        // colours as the palette has entries, however many thousand edges
        // hang off them, so this stays a handful of strokes. Keyed by the
        // colour string itself — `fillFor` already memoises the palette work
        // (see `branchFills`), so this is a map lookup per edge and no colour
        // maths at all.
        const byColour = new Map<string, number[]>()
        for (let n = 0; n < edgeCount; n++) {
          const i = edges[n]!
          const p = parent[i]!
          if (p === -1 || (edgeLit(i, p) && litAlpha >= 1)) continue
          const key = `${fills[i] ?? theme.edgeStroke}|${alphaOfEdge(n)}`
          const bucket = byColour.get(key)
          if (bucket === undefined) byColour.set(key, [i])
          else bucket.push(i)
        }
        for (const [key, bucket] of byColour) {
          const split = key.lastIndexOf('|')
          const alpha = Number(key.slice(split + 1))
          ctx.beginPath()
          for (const i of bucket) traceEdge(i, parent[i]!)
          ctx.strokeStyle = key.slice(0, split)
          if (alpha < 1) ctx.globalAlpha = alpha
          // Not when every connector in the group was held back as straight:
          // the path is empty, and stroking it is a draw call for nothing.
          if (straight.length / 4 < bucket.length) {
            ctx.stroke()
            calls.edgeStrokes += 1
          }
          strokeStraight(null)
          ctx.globalAlpha = 1
        }
      } else {
        const byAlpha = new Map<number, number[]>()
        for (let n = 0; n < edgeCount; n++) {
          const i = edges[n]!
          const p = parent[i]!
          if (p === -1 || (edgeLit(i, p) && litAlpha >= 1)) continue
          const alpha = alphaOfEdge(n)
          const bucket = byAlpha.get(alpha)
          if (bucket === undefined) byAlpha.set(alpha, [i])
          else bucket.push(i)
        }
        ctx.strokeStyle = theme.edgeStroke
        for (const [alpha, bucket] of byAlpha) {
          ctx.beginPath()
          for (const i of bucket) traceEdge(i, parent[i]!)
          if (alpha < 1) ctx.globalAlpha = alpha
          // Not when every connector in the group was held back as straight:
          // the path is empty, and stroking it is a draw call for nothing.
          if (straight.length / 4 < bucket.length) {
            ctx.stroke()
            calls.edgeStrokes += 1
          }
          strokeStraight(null)
          ctx.globalAlpha = 1
        }
      }

      // Pass 2: the highlighted path, drawn after so it lies over the
      // ordinary edges it crosses rather than under them, and thicker, so it
      // reads as a route rather than a recoloured line.
      if (highlight !== null) {
        let anyLit = false
        let litCount = 0
        ctx.beginPath()
        for (let n = 0; n < edgeCount; n++) {
          const i = edges[n]!
          const p = parent[i]!
          if (p === -1 || !edgeLit(i, p)) continue
          traceEdge(i, p)
          anyLit = true
          litCount++
        }
        if (anyLit) {
          // The whole lit pass, halo included, so the route brightens as one
          // thing rather than the line and its glow arriving separately.
          if (litAlpha < 1) ctx.globalAlpha = litAlpha
          // Recoloured, or merely lit — see `Theme.edgeHighlightRecolours`.
          // When the path keeps its own colours it cannot be one path any
          // more, so it is grouped exactly as pass 1 groups the rest.
          const litColour = theme.edgeHighlightRecolours || fills === null ? theme.edgeHighlightStroke : null
          ctx.strokeStyle = litColour ?? theme.edgeHighlightStroke
          ctx.lineWidth = theme.edgeHighlightWidth
          // The halo first, as a second stroke of the SAME path under the
          // line itself: canvas shadows are cast by whatever is drawn, so
          // this is the cheapest way to get one — no offscreen pass, no
          // filter. Screen pixels, deliberately unscaled by `k` (see
          // `edgeHighlightGlow`). Cleared immediately, because the shadow is
          // context state and every node and label drawn after this would
          // otherwise wear it too.
          if (litColour !== null) {
            if (straight.length / 4 < litCount) {
              if (theme.edgeHighlightGlow > 0) {
                ctx.shadowColor = litColour
                ctx.shadowBlur = theme.edgeHighlightGlow
                ctx.stroke()
                ctx.shadowBlur = 0
                ctx.shadowColor = 'transparent'
                calls.edgeStrokes += 1
              }
              ctx.stroke()
              calls.edgeStrokes += 1
            }
            strokeStraight(theme.edgeHighlightGlow > 0 ? litColour : null)
          } else {
            // Per colour, at the highlight's width, each with its own halo:
            // the branch keeps saying which branch it is while the route says
            // where it goes.
            // Retraced below, colour by colour: what the trace above held back
            // would otherwise be drawn twice.
            straight.length = 0
            const byColour = new Map<string, number[]>()
            for (let n = 0; n < edgeCount; n++) {
              const i = edges[n]!
              const p = parent[i]!
              if (p === -1 || !edgeLit(i, p)) continue
              const colour = fills?.[i] ?? theme.edgeStroke
              const bucket = byColour.get(colour)
              if (bucket === undefined) byColour.set(colour, [i])
              else bucket.push(i)
            }
            for (const [colour, bucket] of byColour) {
              ctx.beginPath()
              for (const i of bucket) traceEdge(i, parent[i]!)
              ctx.strokeStyle = colour
              if (straight.length / 4 < bucket.length) {
                if (theme.edgeHighlightGlow > 0) {
                  ctx.shadowColor = colour
                  ctx.shadowBlur = theme.edgeHighlightGlow
                  ctx.stroke()
                  ctx.shadowBlur = 0
                  ctx.shadowColor = 'transparent'
                  calls.edgeStrokes += 1
                }
                ctx.stroke()
                calls.edgeStrokes += 1
              }
              strokeStraight(theme.edgeHighlightGlow > 0 ? colour : null)
            }
          }
          ctx.globalAlpha = 1
        }
      }

      // Pass 3: the flowing ones, last so they lie over everything they
      // cross. The dash offset is worked out from the seconds the engine put
      // on the frame, because this function reads no clock.
      //
      // Dropped entirely at the `block` tier, the same rule and the same
      // reason as the elbow radius above: zoomed out that far a connector is
      // a couple of pixels and the dash is not visible, while dashed
      // stroking costs the rasteriser real work per segment — on a 50k chart
      // that is thousands of edges paying for something nobody can see.
      // They fall into pass 1 and are drawn as ordinary lines, and the
      // caller stops asking for frames (see `Options.edgeFlow`), so a chart
      // zoomed out goes still instead of burning a battery on invisible
      // dashes.
      //
      // `!= null` rather than `!== null`: a frame assembled by hand that
      // leaves the field off should draw an ordinary chart, not take the
      // whole render down on the first edge.
      const flow = frame.tier === 'block' ? null : frame.edgeFlow
      if (flow != null) {
        let anyFlow = false
        ctx.beginPath()
        for (let n = 0; n < edgeCount; n++) {
          const i = edges[n]!
          const p = parent[i]!
          if (p === -1 || flow[i] !== 1) continue
          traceEdge(i, p)
          anyFlow = true
        }
        if (anyFlow) {
          // The whole pattern, not just the first two: a dash array can have
          // any number of segments and repeats over their total.
          let total = 0
          for (const segment of theme.edgeFlowDash) total += segment
          const period = total > 0 ? total : 1
          ctx.setLineDash(theme.edgeFlowDash)
          // Wrapped to one period, so the number stays small however long the
          // page has been open — an offset growing without bound loses
          // precision, and a dash that drifts out of step after an hour is a
          // bug nobody would think to look for. Negative so the dashes travel
          // from parent to child rather than back up the tree.
          ctx.lineDashOffset = -((frame.edgeFlowSeconds * theme.edgeFlowSpeed) % period)
          ctx.strokeStyle = theme.edgeFlowStroke
          ctx.lineWidth = theme.edgeFlowWidth
          ctx.stroke()
          strokeStraight(null)
          // Put it back: the dash is a property of the CONTEXT, and a node
          // outline drawn after this would come out dashed too.
          ctx.setLineDash(EMPTY_DASH)
          ctx.lineDashOffset = 0
          calls.edgeStrokes += 1
        }
      }

      if (edgeArrowsClipped) ctx.restore()
      if (edgeArrows.length > 0) {
        paintOffscreenArrows(
          ctx,
          edgeArrows,
          edgeArrowSize,
          theme.edgeWidth,
          theme.edgeStroke,
          LINK_EDGE_ALPHA,
        )
        ctx.globalAlpha = 1
      }
    }

    const radius = frame.tier === 'block' ? 0 : theme.cornerRadius * k

    // Nodes a collapse is still removing, drawn before the surviving nodes
    // so a settled ancestor paints crisply over whatever is shrinking into
    // it. No label or highlight/drag handling — a ghost is gone from the
    // pruned tree and neither concept applies to it — but it IS stroked,
    // same as a real node at this tier, so the brief window it's visible
    // (see engine.ts's `ghostFadeRaw`, front-loaded specifically so this
    // window is brief) reads as "a card shrinking away" rather than a blank
    // filled rectangle. Stroking costs one extra `ctx.stroke()` per ghost,
    // same as a real node, and ghosts are already bounded to those near the
    // viewport, so this stays within the per-frame budget.
    // `block`-tier fill: a SEPARATE, independently adjustable colour from
    // `nodeFill` (see `theme.blockFill`'s docblock), defaulting to
    // `'transparent'` so the far-zoom shape-only tier shows the connector
    // skeleton without solid boxes by default. The exact string
    // `'transparent'` is treated as "skip the fill call" rather than "fill
    // with a colour that happens to be invisible" — a real `ctx.fill()` per
    // on-screen node at the tier busiest with nodes on screen at once is
    // exactly the kind of per-node cost the 50k budget can't absorb for a
    // no-op paint.
    const blockFillSkipped = frame.tier === 'block' && theme.blockFill === 'transparent'

    const sectors = frame.sectors
    /**
     * Traces node `i` into the current path, as a sector on a wheel or a
     * (rounded) rectangle everywhere else. One function so the fill, the
     * stroke and the selection outline below can't disagree about the shape
     * they are painting.
     *
     * Returns false for a sector with no extent — the collapsed out-of-focus
     * and beyond-the-last-ring nodes a sunburst layout deliberately keeps in
     * the tree so they have somewhere to animate from. They cull in (their
     * bounding box is a degenerate point at a real position) but there is
     * nothing to draw, and asking the canvas to fill a zero-area path per node
     * is a cost with no pixels to show for it.
     */
    const traceNode = (i: number): boolean => {
      if (sectors !== null) {
        const s = i * 6
        const r0 = sectors[s + 2]! * k
        const r1 = sectors[s + 3]! * k
        const a0 = sectors[s + 4]!
        const a1 = sectors[s + 5]!
        if (!isSectorVisible(r0, r1, a0, a1)) return false
        sectorPath(
          ctx,
          sectors[s]! * k + camera.x,
          sectors[s + 1]! * k + camera.y,
          r0,
          r1,
          a0,
          a1,
          theme.sectorRadius,
        )
        return true
      }
      const o = i * 4
      const x = boxes[o]! * k + camera.x
      const y = boxes[o + 1]! * k + camera.y
      const w = boxes[o + 2]! * k
      const h = boxes[o + 3]! * k
      if (radius > 0) ctx.roundRect(x, y, w, h, radius)
      else ctx.rect(x, y, w, h)
      return true
    }

    // A ghost is a rectangle by construction — it is a box tween, and the
    // engine has no sector to hand it once the node has left the tree. On a
    // wheel that would be a rectangle flying across the disc, which reads as a
    // rendering fault rather than as a node leaving; the sectors re-partition
    // to fill the space anyway, so the collapse is already legible without one.
    if (frame.ghostCount > 0 && sectors === null) {
      for (let g = 0; g < frame.ghostCount; g++) {
        if (blockFillSkipped) {
          // Nothing to fill and (at this tier) nothing to stroke either — a
          // ghost has no highlight/drag state to paint some other colour
          // for, so there is genuinely nothing left to draw here.
          calls.nodes++
          continue
        }
        const o = g * 4
        const x = frame.ghostBoxes[o]! * k + camera.x
        const y = frame.ghostBoxes[o + 1]! * k + camera.y
        const w = frame.ghostBoxes[o + 2]! * k
        const h = frame.ghostBoxes[o + 3]! * k
        ctx.globalAlpha = frame.ghostAlpha[g]!
        ctx.beginPath()
        if (radius > 0) ctx.roundRect(x, y, w, h, radius)
        else ctx.rect(x, y, w, h)
        ctx.fillStyle = unlitFill
        ctx.fill()
        if (frame.tier !== 'block') {
          ctx.strokeStyle = theme.nodeStroke
          ctx.lineWidth = theme.nodeStrokeWidth
          ctx.stroke()
        }
        calls.nodes++
      }
      ctx.globalAlpha = 1
    }

    for (let n = 0; n < visibleCount; n++) {
      const i = visible[n]!
      const lit = frame.highlight !== null && frame.highlight[i] === 1
      // Nodes newly revealed by an in-progress expand fade in; `revealAlpha`
      // is null whenever no transition is affecting opacity this frame, so
      // the common case never touches `globalAlpha` for this reason at all.
      const revealAlpha = frame.revealAlpha !== null ? frame.revealAlpha[n]! : 1

      if (i === frame.dragIndex) ctx.globalAlpha = theme.dragGhostAlpha
      else if (revealAlpha < 1) ctx.globalAlpha = revealAlpha

      // A highlighted node stays visible regardless of `blockFill` — the
      // highlight is a deliberate, explicit signal (search/focus), not the
      // ambient node colour the block tier's default transparency is about
      // hiding — so only an UNLIT node at the block tier can be skipped.
      const isSelected = frame.selected !== null && frame.selected[i] === 1
      // Same reasoning as `lit` below: a node the viewer explicitly selected
      // is not ambient colour, so the block tier's transparency does not
      // apply to it.
      if (!lit && !isSelected && blockFillSkipped) {
        calls.nodes++
        if (i === frame.dragIndex || revealAlpha < 1) ctx.globalAlpha = 1
        continue
      }

      ctx.beginPath()
      if (!traceNode(i)) {
        calls.nodes++
        if (i === frame.dragIndex || revealAlpha < 1) ctx.globalAlpha = 1
        continue
      }
      // A lit node either takes the accent or keeps its own colour and gets
      // brighter — see `Theme.nodeHighlightRecolours`. The lift goes through
      // the node's ACTUAL fill (`fillFor`), so on a branch-coloured chart each
      // sector lifts from where it already was rather than towards a shared
      // colour, and which branch it is survives being pointed at.
      const fill = fillFor(i)
      ctx.fillStyle = lit
        ? theme.nodeHighlightRecolours
          ? theme.highlightFill
          : lift(fill, theme.highlightLift)
        : fill
      ctx.fill()
      if (frame.tier !== 'block') {
        if (sectors !== null) {
          // The separation between neighbouring sectors is a hairline in the
          // SURFACE colour, not a border: a sunburst's sectors tile the disc
          // edge to edge, so what a viewer should see between two of them is
          // the page showing through, the way it does between two bars. A
          // `nodeStroke`-coloured outline instead reads as a drawn frame
          // around every segment, which at three rings deep is more ink than
          // data. Skipped entirely at `sectorGap: 0`, for a host that wants
          // one continuous disc.
          //
          // A lit sector keeps the hairline too when `nodeHighlightRecolours`
          // is off: that setting says the pointer is answered by the sector
          // getting brighter, and an amber outline round it was the accent
          // colour coming back in by the edge.
          if (theme.sectorGap > 0) {
            ctx.strokeStyle = lit && theme.nodeHighlightRecolours ? theme.highlightStroke : theme.surface
            ctx.lineWidth = theme.sectorGap
            ctx.stroke()
          }
        } else {
          ctx.strokeStyle = lit ? theme.highlightStroke : theme.nodeStroke
          ctx.lineWidth = theme.nodeStrokeWidth
          ctx.stroke()
        }
      }
      // The selection outline goes OVER whatever the node's own stroke was,
      // rather than replacing it: a selected node is still a highlighted node
      // or a plain one, and losing that says the wrong thing. Drawn at every
      // tier, `block` included — a selection made at a readable zoom has to
      // still be findable after zooming out, which is exactly when it matters.
      if (isSelected) {
        // Re-traced rather than reusing the path above: the sector gap stroke
        // may already have been applied to it, and a second `stroke()` on the
        // same path would lay the selection outline over a hairline that has
        // eaten into the shape's edge. On the rectangular path this is the
        // same geometry either way.
        if (sectors !== null) {
          ctx.beginPath()
          traceNode(i)
        }
        ctx.strokeStyle = theme.selectionStroke
        ctx.lineWidth = theme.selectionStrokeWidth
        ctx.stroke()
      }
      calls.nodes++

      if (i === frame.dragIndex || revealAlpha < 1) ctx.globalAlpha = 1
    }

    // Extra links — see `Frame.links`. Over the node shapes rather than under
    // them: a sunburst's sectors tile the whole disc, so a link drawn first
    // would be painted out end to end. Under the labels, so a link crossing a
    // card does not strike through its name. Few enough to draw whole, with
    // no culling: they come from the host one by one, not from the tree.
    const links = frame.links
    if (links != null && links.length > 0) {
      const { paths, slots } = linkPaths(
        boxes,
        frame.parent,
        frame.sectors,
        links,
        frame.edgeStyle,
        frame.horizontal,
        frame.rtl,
        frame.stack?.kinds ?? null,
      )
      /** One link's `linkPath`, on screen, to `to` — the context, or a
       * `pathRecorder` for its off-screen arrows. */
      const traceLink = (d: readonly number[], to: PathPen): void => {
        const X = (j: number): number => d[j]! * k + camera.x
        const Y = (j: number): number => d[j]! * k + camera.y
        for (let j = 0; j < d.length;) {
          const op = d[j]!
          if (op === LINK_MOVE) to.moveTo(X(j + 1), Y(j + 2))
          else if (op === LINK_LINE) to.lineTo(X(j + 1), Y(j + 2))
          else if (op === LINK_QUAD) to.quadraticCurveTo(X(j + 1), Y(j + 2), X(j + 3), Y(j + 4))
          else to.bezierCurveTo(X(j + 1), Y(j + 2), X(j + 3), Y(j + 4), X(j + 5), Y(j + 6))
          j += op === LINK_CUBIC ? 7 : op === LINK_QUAD ? 5 : 3
        }
      }
      // One stroke per colour: every link in the theme's colour together, and
      // each group a link's own `color` makes on its own.
      const colours = frame.linkColors ?? null
      const colourOf = (p: number): string => colours?.[p] ?? theme.linkStroke
      // With a focused node, its links as usual and every other one faded —
      // unless it has none, when fading them all would only be noise.
      const focus = frame.linkFocus ?? -1
      let focused = false
      if (focus >= 0) {
        for (let p = 0; p < paths.length && !focused; p++) {
          focused = links[p * 2] === focus || links[p * 2 + 1] === focus
        }
      }
      const fadedOf = (p: number): boolean => focused && links[p * 2] !== focus && links[p * 2 + 1] !== focus
      const alphaOf = (faded: boolean): number => (faded ? LINK_FADED_ALPHA : 1)
      // Keyed by colour and whether faded: `0#a78bfa`, `1#14b8a6`.
      const groups = new Map<string, number[]>()
      for (let p = 0; p < paths.length; p++) {
        const key = (fadedOf(p) ? '1' : '0') + colourOf(p)
        const group = groups.get(key)
        if (group === undefined) groups.set(key, [p])
        else group.push(p)
      }
      ctx.save()
      // Where a link runs off the screen with an end out of sight, an arrow
      // at that edge pointing at the end — see `offscreenEndArrows`. Found
      // before the links are drawn, so they can be kept off the stretch in
      // front of each — see `clipOffArrowTails` — and painted after them.
      const viewW = surface.width / devicePixelRatio
      const viewH = surface.height / devicePixelRatio
      const size = LINK_EDGE_ARROW + theme.linkWidth * 0.5
      const linkArrows = new Map<string, number[]>()
      const linkTails: number[] = []
      for (const [key, group] of theme.offscreenArrows ? groups : []) {
        const out: number[] = []
        for (const p of group) {
          // The line exactly as drawn, curves sampled, so the arrow sits on it.
          const pts: number[] = []
          traceLink(paths[p]!, pathRecorder(pts))
          offscreenEndArrows(out, linkTails, pts, viewW, viewH, size, `l${p}`, turnArrow)
        }
        if (out.length > 0) linkArrows.set(key, out)
      }
      const linksClipped = clipOffArrowTails(ctx, linkTails, size, theme.linkWidth, viewW, viewH)
      ctx.setLineDash(theme.linkDash)
      ctx.lineWidth = theme.linkWidth
      for (const [key, group] of groups) {
        const colour = key.slice(1)
        ctx.globalAlpha = alphaOf(key[0] === '1')
        ctx.beginPath()
        for (const p of group) traceLink(paths[p]!, ctx)
        ctx.strokeStyle = colour
        ctx.stroke()
        calls.edgeStrokes += 1
      }
      ctx.setLineDash(EMPTY_DASH)
      if (linksClipped) ctx.restore()
      for (const [key, out] of linkArrows) {
        paintOffscreenArrows(
          ctx,
          out,
          size,
          theme.linkWidth,
          key.slice(1),
          alphaOf(key[0] === '1') * LINK_EDGE_ALPHA,
        )
      }

      // Arrowheads and labels, solid, in screen pixels so they keep their
      // size at any zoom — see `linkMarks`.
      const arrows = frame.linkArrows ?? null
      const folded = frame.linkFolded ?? null
      const labels =
        frame.tier === 'block' || theme.labelColour === 'transparent' ? null : (frame.linkLabels ?? null)
      if (arrows !== null || folded !== null || labels !== null) {
        const arrowAt = (x: number, y: number, dx: number, dy: number, leg: number): void => {
          const head = linkArrowFit(theme.linkWidth, leg * k)
          const tx = x * k + camera.x
          const ty = y * k + camera.y
          const bx = tx - dx * head
          const by = ty - dy * head
          ctx.moveTo(tx, ty)
          ctx.lineTo(bx - dy * head * 0.45, by + dx * head * 0.45)
          ctx.lineTo(bx + dy * head * 0.45, by - dx * head * 0.45)
          ctx.closePath()
        }
        const ring = linkRingRadius(theme.linkWidth)
        for (const [key, group] of groups) {
          const colour = key.slice(1)
          ctx.globalAlpha = alphaOf(key[0] === '1')
          if (arrows !== null) {
            // Not on an end that stands in for a hidden node: the arrow would
            // name the collapsed ancestor as the other side.
            ctx.beginPath()
            for (const p of group) {
              const flags = (arrows[p] ?? 0) & ~(folded?.[p] ?? 0)
              if (flags === 0) continue
              const m = linkMarks(paths[p]!)
              if (flags & LINK_ARROW_END) arrowAt(m.ex, m.ey, m.edx, m.edy, m.eLeg)
              if (flags & LINK_ARROW_START) arrowAt(m.sx, m.sy, m.sdx, m.sdy, m.sLeg)
            }
            ctx.fillStyle = colour
            ctx.fill()
          }
          if (folded !== null) {
            // An open ring where an end went into a collapsed branch: the
            // node it means is in there, not the card it touches. Just
            // outside the box, touching it, so a card drawn over the canvas
            // does not hide half of it.
            ctx.beginPath()
            for (const p of group) {
              const flags = folded[p] ?? 0
              if (flags === 0) continue
              const m = linkMarks(paths[p]!)
              const ends: Array<[number, number, number, number]> = []
              if (flags & LINK_ARROW_END) ends.push([m.ex, m.ey, m.edx, m.edy])
              if (flags & LINK_ARROW_START) ends.push([m.sx, m.sy, m.sdx, m.sdy])
              for (const [x, y, dx, dy] of ends) {
                const cx = x * k + camera.x - dx * ring
                const cy = y * k + camera.y - dy * ring
                ctx.moveTo(cx + ring, cy)
                ctx.arc(cx, cy, ring, 0, Math.PI * 2)
              }
            }
            ctx.fillStyle = theme.surface
            ctx.fill()
            ctx.lineWidth = theme.linkWidth
            ctx.strokeStyle = colour
            ctx.stroke()
          }
        }
        if (labels !== null) {
          // Saved so the text state set here cannot leak into the label pass.
          ctx.save()
          ctx.font = theme.linkLabelFont
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const lineHeight = lineHeightOf(theme.linkLabelFont)
          // Shrinks with the chart when zoomed out, as the cards' own text
          // does, rather than staying full size over cards that got small —
          // and goes once it would be too small to read.
          const scale = Math.min(1, k)
          const placed: number[] = []
          const edgeRoom = theme.offscreenArrows
            ? LINK_EDGE_INSET + (LINK_EDGE_ARROW + theme.linkWidth * 0.5) * 4 + 4
            : 4
          if (lineHeight * scale >= LINK_LABEL_MIN_PX) {
            for (let p = 0; p < paths.length; p++) {
              const text = labels[p]
              if (text == null || text === '') continue
              const w = (ctx.measureText(text).width + LINK_LABEL_PAD_X * 2) * scale
              const h = (lineHeight + LINK_LABEL_PAD_Y * 2) * scale
              // Kept on screen: on a link longer than the view, on the part of
              // it that is in view rather than off at its middle.
              // Clear of the edge by the off-screen arrow's room, so a label
              // stuck to the edge sits just inside the arrow, not over it.
              const mx = w / 2 + edgeRoom
              const my = h / 2 + edgeRoom
              const at = linkLabelPoint(
                paths[p]!,
                LINK_LABEL_AT[slots[p]! % LINK_LABEL_AT.length]!,
                (mx - camera.x) / k,
                (my - camera.y) / k,
                (viewW - mx - camera.x) / k,
                (viewH - my - camera.y) / k,
              )
              if (at === null) continue
              const cx = at.x * k + camera.x
              const cy = at.y * k + camera.y
              // Not over a label already drawn: two pills on one spot are
              // neither readable.
              let clear = true
              for (let q = 0; q < placed.length && clear; q += 4) {
                clear =
                  cx + w / 2 <= placed[q]! ||
                  cx - w / 2 >= placed[q + 2]! ||
                  cy + h / 2 <= placed[q + 1]! ||
                  cy - h / 2 >= placed[q + 3]!
              }
              if (!clear) continue
              placed.push(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)
              ctx.globalAlpha = alphaOf(fadedOf(p))
              ctx.setTransform(
                devicePixelRatio * scale,
                0,
                0,
                devicePixelRatio * scale,
                cx * devicePixelRatio,
                cy * devicePixelRatio,
              )
              const bw = w / scale
              const bh = h / scale
              ctx.beginPath()
              ctx.roundRect(-bw / 2, -bh / 2, bw, bh, bh / 2)
              ctx.fillStyle = theme.surface
              ctx.fill()
              ctx.lineWidth = 1
              ctx.strokeStyle = colourOf(p)
              ctx.stroke()
              ctx.fillStyle = theme.labelColour
              ctx.fillText(text, 0, 0)
            }
          }
          ctx.restore()
        }
      }
      ctx.restore()
    }

    // "There is more inside this." Drawn between the nodes and the labels, so
    // it sits over its own node and under the text — see `Frame.hasHidden` for
    // why the wheel needs a mark at all.
    //
    // Skipped at the `block` tier along with the labels: at a zoom where a node
    // is a few pixels of colour, a mark on it is a few pixels of noise.
    const hidden = theme.hiddenMark ? frame.hasHidden : null
    if (hidden !== null && frame.tier !== 'block') {
      ctx.lineWidth = 1.5
      for (let n = 0; n < visibleCount; n++) {
        const i = visible[n]!
        if (hidden[i] !== 1) continue
        // With its node: during an opening's first phase the children are not
        // drawn yet, and their marks alone read as the parent's own, moved.
        const revealAlpha = frame.revealAlpha !== null ? frame.revealAlpha[n]! : 1
        if (revealAlpha <= 0) continue
        if (sectors !== null) {
          // A second arc just inside the segment's outer edge, in its own
          // label ink: it reads as the beginning of the ring that would be
          // there if the branch were open. Drawn inside rather than outside
          // because outside is where the NEXT ring lives, and a mark there
          // would be a promise about space that is already spoken for.
          const s = i * 6
          const r1 = sectors[s + 3]! * k
          const r0 = sectors[s + 2]! * k
          const inset = Math.min(4, (r1 - r0) * 0.28)
          if (inset < 1.5) continue
          ctx.beginPath()
          ctx.arc(
            sectors[s]! * k + camera.x,
            sectors[s + 1]! * k + camera.y,
            r1 - inset,
            sectors[s + 4]!,
            sectors[s + 5]!,
            false,
          )
          ctx.strokeStyle = inkOn(fillFor(i), theme.labelColour, theme.labelColourInverse)
          ctx.globalAlpha = 0.55 * revealAlpha
          ctx.stroke()
          ctx.globalAlpha = 1
        } else {
          // Rectangular layouts: a short stub leaving the node the way its
          // first connector would, ending in a dot. Same idea as the wheel's
          // inner arc — the beginning of the branch that is there but not
          // drawn — and it is the ONLY thing on a tidy or file chart that says
          // so at a zoom where the cards are gone and there is no toggle
          // button to notice.
          // A card in a stacked column hangs it from its own spine, cut to the
          // gap above the next card — see `stackedStub`.
          const stack = frame.stack != null && (frame.stack.kinds[i] ?? 0) !== 0 ? frame.stack : null
          const stub: { x: number; y: number; dx: number; dy: number; room?: number } | null = stack
            ? stackedStub(
                frame.rtl,
                boxes[i * 4]!,
                boxes[i * 4 + 1]!,
                boxes[i * 4 + 2]!,
                boxes[i * 4 + 3]!,
                stack,
              )
            : hiddenStub(
                frame.edgeStyle,
                frame.horizontal,
                frame.rtl,
                boxes[i * 4]!,
                boxes[i * 4 + 1]!,
                boxes[i * 4 + 2]!,
                boxes[i * 4 + 3]!,
                frame.reversed,
              )
          if (stub === null) continue
          // A group head's mark stays inside its box: cut to the room between
          // the card and the box's edge, which is the box's padding on a
          // closed head.
          const slot = frame.groups == null ? -1 : (frame.groups.slotOf[i] ?? -1)
          if (slot !== -1) {
            const g = frame.groups!.boxes
            const o = slot * 4
            const room =
              stub.dx > 0
                ? g[o]! + g[o + 2]! - stub.x
                : stub.dx < 0
                  ? stub.x - g[o]!
                  : stub.dy > 0
                    ? g[o + 1]! + g[o + 3]! - stub.y
                    : stub.y - g[o + 1]!
            stub.room = Math.min(stub.room ?? Infinity, room)
          }
          // Screen-space length, so the mark stays the same size however far
          // out the camera is — a world-length stub would vanish at the zoom
          // where it matters most.
          const sx = stub.x * k + camera.x
          const sy = stub.y * k + camera.y
          const len = markLength(stub.room, k)
          const ex = sx + stub.dx * len
          const ey = sy + stub.dy * len
          ctx.strokeStyle = theme.edgeStroke
          ctx.globalAlpha = 0.75 * revealAlpha
          ctx.beginPath()
          ctx.moveTo(sx, sy)
          ctx.lineTo(ex, ey)
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(ex, ey, HIDDEN_DOT_PX, 0, Math.PI * 2, false)
          ctx.fillStyle = theme.edgeStroke
          ctx.fill()
          ctx.globalAlpha = 1
        }
      }
    }

    // `'transparent'` means no labels at all — skipped, not drawn invisibly,
    // the same rule as `blockFill` above. For a host that puts its own card
    // over every node and would rather show the shapes alone, when zoomed out
    // past them, than a row of names cut down to their first four letters.
    if (frame.tier !== 'block' && frame.labels.length > 0 && theme.labelColour !== 'transparent') {
      ctx.fillStyle = theme.labelColour
      ctx.font = theme.labelFont
      ctx.textBaseline = 'middle'
      const pad = theme.labelPadding * k

      if (sectors !== null) {
        // --- Sunburst: text laid on the sector itself.
        //
        // This is what makes a wheel readable rather than decorative, and it
        // is also the relief the palette's contrast notes require: several of
        // the categorical hues sit under 3:1 against a light page, and a
        // visible label on the mark is what discharges that. Two consequences
        // follow, both handled here — the ink is chosen per sector against the
        // fill actually behind it, and a sector too small to hold text simply
        // goes unlabelled rather than being given a clipped one.
        const lineHeight = lineHeightOf(theme.labelFont)
        ctx.textAlign = 'center'
        for (let n = 0; n < visibleCount; n++) {
          const i = visible[n]!
          const label = frame.labels[i]
          if (label === undefined || label === '') continue
          const s = i * 6
          const place = labelPlacement(
            sectors[s + 2]! * k,
            sectors[s + 3]! * k,
            sectors[s + 4]!,
            sectors[s + 5]!,
            lineHeight,
          )
          if (place === null) continue
          const text = measurer.truncate(label, place.maxWidth)
          if (text === '') continue
          const revealAlpha = frame.revealAlpha !== null ? frame.revealAlpha[n]! : 1
          ctx.save()
          if (revealAlpha < 1) ctx.globalAlpha = revealAlpha
          ctx.translate(sectors[s]! * k + camera.x + place.x, sectors[s + 1]! * k + camera.y + place.y)
          if (place.angle !== 0) ctx.rotate(place.angle)
          // Ink chosen against what is actually behind the text. A lit sector
          // under `nodeHighlightRecolours: false` is its own fill LIFTED, not
          // the accent — on a dark theme that lift turns a mid blue pale, and
          // the light ink picked for the unlit blue all but vanished on it.
          const lit = frame.highlight !== null && frame.highlight[i] === 1
          ctx.fillStyle = !lit
            ? inkOn(fillFor(i), theme.labelColour, theme.labelColourInverse)
            : theme.nodeHighlightRecolours
              ? theme.labelColour
              : inkOn(lift(fillFor(i), theme.highlightLift), theme.labelColour, theme.labelColourInverse)
          ctx.fillText(text, 0, 0)
          ctx.restore()
          calls.labels++
        }
        ctx.textAlign = 'left'
      } else {
        for (let n = 0; n < visibleCount; n++) {
          const i = visible[n]!
          const label = frame.labels[i]
          if (label === undefined || label === '') continue
          const o = i * 4
          const w = boxes[o + 2]! * k
          const text = measurer.truncate(label, Math.max(0, w - pad * 2))
          if (text === '') continue
          const revealAlpha = frame.revealAlpha !== null ? frame.revealAlpha[n]! : 1
          if (revealAlpha < 1) ctx.globalAlpha = revealAlpha
          ctx.fillText(
            text,
            boxes[o]! * k + camera.x + pad,
            (boxes[o + 1]! + boxes[o + 3]! / 2) * k + camera.y,
          )
          if (revealAlpha < 1) ctx.globalAlpha = 1
          calls.labels++
        }
      }
    }

    // The drop preview, drawn over the nodes and their labels: it is the most
    // important thing on screen for as long as it is there, and a drag is
    // exactly when a viewer is looking for it rather than at the data.
    //
    // A preview of the RESULT, not a hover state. `into` outlines the target;
    // `before`/`after` draw a line along the edge the node would arrive at.
    // Lighting up whatever is under the pointer would leave the three modes
    // indistinguishable, and the edge bands exist precisely because they mean
    // different things.
    // Group titles stuck to the top of the view, over the cards and their
    // names: their strips have gone above the view and the boxes have not —
    // see `placeGroupTitles`. Not when the cards are HTML over this canvas:
    // the page draws these above them instead.
    if (titleAt !== null && groups !== null && frame.groupTitlesInDom !== true) {
      for (let s = 0; s < groups.count; s++) {
        if (titleAt[s * 4 + 3] === TITLE_STUCK)
          drawGroupTitle(groups, s, titleAt, titleScale, frame.rtl, true)
      }
    }

    if (frame.dropIndex !== -1) {
      const i = frame.dropIndex
      ctx.strokeStyle = frame.dropValid ? theme.dropStroke : theme.dropRefusedStroke
      ctx.lineWidth = theme.dropStrokeWidth
      if (frame.dropMode === 'into') {
        ctx.beginPath()
        if (traceNode(i)) ctx.stroke()
      } else {
        // The insertion line runs ACROSS the axis siblings are laid out along
        // — the same axis the edge bands were measured on, so the line appears
        // exactly where the pointer said. On a wheel `dropMode` is always
        // `into`, so this branch is never a question of angles.
        const o = i * 4
        const x = boxes[o]! * k + camera.x
        const y = boxes[o + 1]! * k + camera.y
        const w = boxes[o + 2]! * k
        const h = boxes[o + 3]! * k
        // A card in a stacked column has its siblings above and below it, like
        // a row in a file list.
        const inStack = frame.stack != null && (frame.stack.kinds[i] ?? 0) !== 0
        const list = frame.edgeStyle === 'folder' || inStack
        const along = list || frame.horizontal ? 'y' : 'x'
        // `rtl` runs siblings the other way, except down a list.
        const after = (frame.dropMode === 'after') !== (frame.rtl && !list)
        ctx.beginPath()
        if (along === 'y') {
          const lineY = after ? y + h : y
          ctx.moveTo(x, lineY)
          ctx.lineTo(x + w, lineY)
        } else {
          const lineX = after ? x + w : x
          ctx.moveTo(lineX, y)
          ctx.lineTo(lineX, y + h)
        }
        ctx.stroke()
      }
    }

    // Where the keyboard is. The row that has focus is in the hidden tree, so
    // this is all a sighted keyboard user has to go by: no animation, nothing
    // that fades. Clear of the card, so HTML over the canvas does not cover it
    // and a selected card shows both; on `surface`, so it reads on any fill.
    const at = frame.keyboardFocus ?? -1
    if (at !== -1) {
      ctx.beginPath()
      let traced = true
      if (sectors !== null) traced = traceNode(at)
      else {
        const o = at * 4
        const gap = 4
        const x = boxes[o]! * k + camera.x - gap
        const y = boxes[o + 1]! * k + camera.y - gap
        const w = boxes[o + 2]! * k + gap * 2
        const h = boxes[o + 3]! * k + gap * 2
        if (radius > 0) ctx.roundRect(x, y, w, h, radius + gap)
        else ctx.rect(x, y, w, h)
      }
      if (traced) {
        ctx.strokeStyle = theme.surface
        ctx.lineWidth = 5
        ctx.stroke()
        ctx.strokeStyle = theme.selectionStroke
        ctx.lineWidth = 2
        ctx.stroke()
      }
    }

    // One-shot expand/collapse confirmation ring, drawn last so it isn't
    // occluded by a neighbouring node or its own label. One small
    // pair of strokes regardless of tree size — at most one ring is ever live (see
    // engine.ts's `setOpen`), so this never threatens the frame budget.
    //
    // Growth and presence are separate curves: the ring drifts outward on
    // `easeOutCubic` while its opacity rises and falls on its own bell (see
    // `presence` below), so it is never at full size and full strength at
    // once — the thing that made the old flash feel like a flare.
    //
    // `theme.ringMaxOffset`/`ringStrokeWidth` are screen pixels applied
    // directly here, in already-screen-space coordinates (`* k + camera.xy`
    // has already happened) — see their docblocks in theme.ts for why this
    // renderer needs no further division by `k` the way a world-space,
    // ctx-transform-scaled pipeline would.
    if (frame.ringActive) {
      const progress = frame.ringProgress
      const rb = frame.ringBox
      const x = rb[0]! * k + camera.x
      const y = rb[1]! * k + camera.y
      const w = rb[2]! * k
      const h = rb[3]! * k
      const baseRadius = frame.tier === 'block' ? 0 : theme.cornerRadius * k
      // The node's own colour where the chart has one: a confirmation in the
      // branch's colour reads as the card answering, where a fixed accent
      // arriving on a card that carries another colour reads as an alert.
      const ringIndex = frame.ringIndex ?? -1
      const colour =
        fills !== null && theme.edgeBranchColours && ringIndex >= 0
          ? (fills[ringIndex] ?? theme.ringStroke)
          : theme.ringStroke
      const outline = (offset: number): void => {
        ctx.beginPath()
        const r = baseRadius > 0 ? baseRadius + offset : 0
        if (r > 0) ctx.roundRect(x - offset, y - offset, w + offset * 2, h + offset * 2, r)
        else ctx.rect(x - offset, y - offset, w + offset * 2, h + offset * 2)
      }
      ctx.strokeStyle = colour

      // A quiet acknowledgement, not an alert: the card breathes out once in
      // its own colour and the breath dissolves. No glow (`shadowBlur` reads
      // as glare on a light surface and costs a blur per frame) and no
      // full-strength hold — the strongest it ever gets is about half
      // opaque, for an instant, and it eases in and out of that rather than
      // arriving on it.
      //
      // `presence` is a bell over the flash: up quickly (the click is felt at
      // once), down slowly (nothing snaps off).
      const spread = easeOutCubic(progress)
      const rise = Math.min(1, progress / 0.18)
      const fall = 1 - easeOutCubic(Math.max(0, (progress - 0.18) / 0.82))
      const presence = rise * (2 - rise) * fall
      if (presence > 0.01) {
        // 1. The halo: a wide, faint band drifting a little way out from the
        //    card — the soft part, the colour seen more than the line.
        ctx.globalAlpha = 0.14 * presence
        ctx.lineWidth = theme.ringStrokeWidth * 4
        outline(theme.ringMaxOffset * (0.6 + 1.2 * spread))
        ctx.stroke()

        // 2. The edge: one thin line just outside the card, which says WHICH
        //    card answered.
        ctx.globalAlpha = 0.5 * presence
        ctx.lineWidth = theme.ringStrokeWidth
        outline(theme.ringMaxOffset * (0.4 + 0.6 * spread))
        ctx.stroke()
      }

      ctx.globalAlpha = 1
    }

    ctx.restore()
    stats.lastDrawCalls = calls
  }

  const setTheme = (next: Theme): void => {
    theme = next
  }

  return {
    resize,
    draw,
    setTheme,
    get stats() {
      return stats
    },
  }
}
