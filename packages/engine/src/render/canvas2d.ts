import type { TextMeasurer } from '../text/measure.js'
import type { DrawCallStats, Frame, Renderer, RenderContext2D, RenderSurface } from './renderer.js'
import type { Theme } from './theme.js'
import { easeOutCubic } from '../viewport.js'
import {
  bezierControls,
  edgeAnchors,
  hiddenStub,
  HIDDEN_DOT_PX,
  HIDDEN_STUB_PX,
  LINK_ARROW_END,
  LINK_ARROW_START,
  LINK_CUBIC,
  LINK_LABEL_AT,
  LINK_LABEL_PAD_X,
  LINK_LABEL_PAD_Y,
  LINK_LINE,
  LINK_MOVE,
  LINK_QUAD,
  linkArrowLength,
  linkMarks,
  linkPaths,
} from './edge-geometry.js'
import { computeNodeFills, inkOn, lift } from './palette.js'
import {
  isSectorVisible,
  labelPlacement,
  lineHeightOf,
  normaliseUpright,
  SECTOR_LABEL_PAD,
  sectorPath,
} from './sector.js'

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
  let devicePixelRatio = 1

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
    const bend = (cornerX: number, cornerY: number, x: number, y: number, r: number): void => {
      if (ctx.arcTo !== undefined) ctx.arcTo(cornerX, cornerY, x, y, r)
      else ctx.quadraticCurveTo(cornerX, cornerY, x, y)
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

    const traceEdge = (i: number, p: number): void => {
      const io = i * 4
      const po = p * 4
      if (frame.edgeStyle !== 'tiered') {
        // Anchors from the shared source (`edge-geometry.ts`), so the drawn
        // path, the engine's cull box and the SVG export cannot disagree about
        // where a connector starts and ends.
        const a = edgeAnchors(
          frame.edgeStyle,
          frame.horizontal,
          frame.rtl,
          boxes[po]!,
          boxes[po + 1]!,
          boxes[po + 2]!,
          boxes[po + 3]!,
          boxes[io]!,
          boxes[io + 1]!,
          boxes[io + 2]!,
          boxes[io + 3]!,
        )
        const px = a.px * k + camera.x
        const py = a.py * k + camera.y
        const cx = a.cx * k + camera.x
        const cy = a.cy * k + camera.y
        ctx.moveTo(px, py)
        if (frame.edgeStyle === 'bezier') {
          // Control points from the shared source, for the same reason the
          // anchors are: the SVG export draws this curve too, and the two
          // have to be the same curve.
          const c = bezierControls(a, frame.horizontal)
          ctx.bezierCurveTo(
            c.c1x * k + camera.x,
            c.c1y * k + camera.y,
            c.c2x * k + camera.x,
            c.c2y * k + camera.y,
            cx,
            cy,
          )
        } else if (frame.edgeStyle === 'spoke') {
          // Centre to centre, straight. On concentric rings that line is
          // already radial, so nothing is gained by bending it.
          ctx.lineTo(cx, cy)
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
            ctx.lineTo(px, cy)
            ctx.lineTo(cx, cy)
          } else {
            const dirDown = cy > py ? 1 : -1
            const dirOut = cx > px ? 1 : -1
            ctx.lineTo(px, cy - dirDown * r)
            bend(px, cy, px + dirOut * r, cy, r)
            ctx.lineTo(cx, cy)
          }
        }
        return
      }
      {
        if (frame.horizontal) {
          // Growth axis is x: leave the parent's right edge, split on x.
          const px = (boxes[po]! + boxes[po + 2]!) * k + camera.x
          const py = (boxes[po + 1]! + boxes[po + 3]! / 2) * k + camera.y
          const cx = boxes[io]! * k + camera.x
          const cy = (boxes[io + 1]! + boxes[io + 3]! / 2) * k + camera.y
          const midX = (px + cx) / 2
          const r =
            edgeRadius > 0
              ? clampEdgeCornerRadius(Math.abs(midX - px), Math.abs(cy - py), Math.abs(cx - midX), edgeRadius)
              : 0
          if (Math.abs(cy - py) < ALIGNED) {
            // In line with its parent: one straight segment, stroked on its
            // own — see `straight`.
            straight.push(px, py, cx, cy)
            return
          }
          ctx.moveTo(px, py)
          if (r <= 0) {
            ctx.lineTo(midX, py)
            ctx.lineTo(midX, cy)
            ctx.lineTo(cx, cy)
          } else {
            const dir0 = midX > px ? 1 : -1
            const dirMid = cy > py ? 1 : -1
            const dir2 = cx > midX ? 1 : -1
            ctx.lineTo(midX - dir0 * r, py)
            bend(midX, py, midX, py + dirMid * r, r)
            ctx.lineTo(midX, cy - dirMid * r)
            bend(midX, cy, midX + dir2 * r, cy, r)
            ctx.lineTo(cx, cy)
          }
        } else {
          const px = (boxes[po]! + boxes[po + 2]! / 2) * k + camera.x
          const py = (boxes[po + 1]! + boxes[po + 3]!) * k + camera.y
          const cx = (boxes[io]! + boxes[io + 2]! / 2) * k + camera.x
          const cy = boxes[io + 1]! * k + camera.y
          const midY = (py + cy) / 2
          const r =
            edgeRadius > 0
              ? clampEdgeCornerRadius(Math.abs(midY - py), Math.abs(cx - px), Math.abs(cy - midY), edgeRadius)
              : 0
          if (Math.abs(cx - px) < ALIGNED) {
            // Straight below its parent: one straight segment, stroked on its
            // own — see `straight`.
            straight.push(px, py, cx, cy)
            return
          }
          ctx.moveTo(px, py)
          if (r <= 0) {
            ctx.lineTo(px, midY)
            ctx.lineTo(cx, midY)
            ctx.lineTo(cx, cy)
          } else {
            const dir0 = midY > py ? 1 : -1
            const dirMid = cx > px ? 1 : -1
            const dir2 = cy > midY ? 1 : -1
            ctx.lineTo(px, midY - dir0 * r)
            bend(px, midY, px + dirMid * r, midY, r)
            ctx.lineTo(cx - dirMid * r, midY)
            bend(cx, midY, cx, midY + dir2 * r, r)
            ctx.lineTo(cx, cy)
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
      )
      ctx.beginPath()
      for (const d of paths) {
        const X = (j: number): number => d[j]! * k + camera.x
        const Y = (j: number): number => d[j]! * k + camera.y
        for (let j = 0; j < d.length;) {
          const op = d[j]!
          if (op === LINK_MOVE) ctx.moveTo(X(j + 1), Y(j + 2))
          else if (op === LINK_LINE) ctx.lineTo(X(j + 1), Y(j + 2))
          else if (op === LINK_QUAD) ctx.quadraticCurveTo(X(j + 1), Y(j + 2), X(j + 3), Y(j + 4))
          else ctx.bezierCurveTo(X(j + 1), Y(j + 2), X(j + 3), Y(j + 4), X(j + 5), Y(j + 6))
          j += op === LINK_CUBIC ? 7 : op === LINK_QUAD ? 5 : 3
        }
      }
      ctx.setLineDash(theme.linkDash)
      ctx.strokeStyle = theme.linkStroke
      ctx.lineWidth = theme.linkWidth
      ctx.stroke()
      ctx.setLineDash(EMPTY_DASH)
      calls.edgeStrokes += 1

      // Arrowheads and labels, solid, in screen pixels so they keep their
      // size at any zoom — see `linkMarks`.
      const arrows = frame.linkArrows ?? null
      const labels =
        frame.tier === 'block' || theme.labelColour === 'transparent' ? null : (frame.linkLabels ?? null)
      if (arrows !== null || labels !== null) {
        const head = linkArrowLength(theme.linkWidth)
        const arrowAt = (x: number, y: number, dx: number, dy: number): void => {
          const tx = x * k + camera.x
          const ty = y * k + camera.y
          const bx = tx - dx * head
          const by = ty - dy * head
          ctx.moveTo(tx, ty)
          ctx.lineTo(bx - dy * head * 0.45, by + dx * head * 0.45)
          ctx.lineTo(bx + dy * head * 0.45, by - dx * head * 0.45)
          ctx.closePath()
        }
        if (arrows !== null) {
          ctx.beginPath()
          for (let p = 0; p < paths.length; p++) {
            const flags = arrows[p] ?? 0
            if (flags === 0) continue
            const m = linkMarks(paths[p]!)
            if (flags & LINK_ARROW_END) arrowAt(m.ex, m.ey, m.edx, m.edy)
            if (flags & LINK_ARROW_START) arrowAt(m.sx, m.sy, m.sdx, m.sdy)
          }
          ctx.fillStyle = theme.linkStroke
          ctx.fill()
        }
        if (labels !== null) {
          // Saved so the text state set here cannot leak into the label pass.
          ctx.save()
          ctx.font = theme.linkLabelFont
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const lineHeight = lineHeightOf(theme.linkLabelFont)
          for (let p = 0; p < paths.length; p++) {
            const text = labels[p]
            if (text == null || text === '') continue
            const m = linkMarks(paths[p]!, LINK_LABEL_AT[slots[p]! % LINK_LABEL_AT.length])
            const cx = m.mx * k + camera.x
            const cy = m.my * k + camera.y
            const w = ctx.measureText(text).width + LINK_LABEL_PAD_X * 2
            const h = lineHeight + LINK_LABEL_PAD_Y * 2
            ctx.beginPath()
            ctx.roundRect(cx - w / 2, cy - h / 2, w, h, h / 2)
            ctx.fillStyle = theme.surface
            ctx.fill()
            ctx.lineWidth = 1
            ctx.strokeStyle = theme.linkStroke
            ctx.stroke()
            ctx.fillStyle = theme.labelColour
            ctx.fillText(text, cx, cy)
          }
          ctx.restore()
        }
      }
    }

    // "There is more inside this." Drawn between the nodes and the labels, so
    // it sits over its own node and under the text — see `Frame.hasHidden` for
    // why the wheel layouts need a mark at all.
    //
    // Skipped at the `block` tier along with the labels: at a zoom where a node
    // is a few pixels of colour, a mark on it is a few pixels of noise.
    const hidden = theme.hiddenMark ? frame.hasHidden : null
    if (hidden !== null && frame.tier !== 'block') {
      ctx.lineWidth = 1.5
      for (let n = 0; n < visibleCount; n++) {
        const i = visible[n]!
        if (hidden[i] !== 1) continue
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
          ctx.globalAlpha = 0.55
          ctx.stroke()
          ctx.globalAlpha = 1
        } else if (frame.angles !== null) {
          // A halo around the marker — the same "there is a ring here you
          // cannot see" idea, at the scale of a dot.
          const o = i * 4
          const w = boxes[o + 2]! * k
          const h = boxes[o + 3]! * k
          // Clear of the marker, not hugging it: at three pixels out, in the
          // marker's own colour, the ring read as a soft edge on the dot
          // rather than as a second thing — which is the one reading it must
          // not have. Five and most of the way opaque, so it is a RING with a
          // gap inside it.
          ctx.beginPath()
          ctx.arc(
            (boxes[o]! + boxes[o + 2]! / 2) * k + camera.x,
            (boxes[o + 1]! + boxes[o + 3]! / 2) * k + camera.y,
            Math.max(w, h) / 2 + 5,
            0,
            Math.PI * 2,
            false,
          )
          ctx.strokeStyle = fills !== null ? fillFor(i) : theme.labelColour
          ctx.globalAlpha = 0.85
          ctx.stroke()
          ctx.globalAlpha = 1
        } else {
          // Rectangular layouts: a short stub leaving the node the way its
          // first connector would, ending in a dot. Same idea as the wheel's
          // inner arc — the beginning of the branch that is there but not
          // drawn — and it is the ONLY thing on a tidy or file chart that says
          // so at a zoom where the cards are gone and there is no toggle
          // button to notice.
          const stub = hiddenStub(
            frame.edgeStyle,
            frame.horizontal,
            frame.rtl,
            boxes[i * 4]!,
            boxes[i * 4 + 1]!,
            boxes[i * 4 + 2]!,
            boxes[i * 4 + 3]!,
          )
          if (stub === null) continue
          // Screen-space length, so the mark stays the same size however far
          // out the camera is — a world-length stub would vanish at the zoom
          // where it matters most.
          const sx = stub.x * k + camera.x
          const sy = stub.y * k + camera.y
          const ex = sx + stub.dx * HIDDEN_STUB_PX
          const ey = sy + stub.dy * HIDDEN_STUB_PX
          ctx.strokeStyle = theme.edgeStroke
          ctx.globalAlpha = 0.75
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
      } else if (frame.angles !== null) {
        // --- Radial: the card stays axis-aligned, the NAME radiates.
        //
        // Laid just outside the card along its own ray and turned to follow
        // it, flipping on the left-hand side of the wheel so nothing reads
        // upside down. This is the difference between a radial chart whose
        // outer ring is a crowd of overlapping horizontal labels and one you
        // can actually read: at a constant angular spacing, tangentially
        // crowded text has room to run outward instead.
        const angles = frame.angles
        // Screen-space room for one radiating name: what the layout reserved
        // outside the outermost ring, minus the marker's own half-width the
        // text starts after.
        const radialRoom = frame.labelSpace * k
        ctx.textAlign = 'left'
        for (let n = 0; n < visibleCount; n++) {
          const i = visible[n]!
          const label = frame.labels[i]
          if (label === undefined || label === '') continue
          const o = i * 4
          const w = boxes[o + 2]! * k
          const h = boxes[o + 3]! * k
          const cx = (boxes[o]! + boxes[o + 2]! / 2) * k + camera.x
          const cy = (boxes[o + 1]! + boxes[o + 3]! / 2) * k + camera.y
          // Room to run outward: whatever the label allowance the layout
          // reserved outside the last ring is, in screen units. Bounded by the
          // card's own width as a proxy, which is exactly what `radial`'s
          // bounds reserved for it.
          const angle = angles[i]!
          const revealAlpha = frame.revealAlpha !== null ? frame.revealAlpha[n]! : 1
          // No ray — the node is ON the centre (see `radial`'s `NaN`). Its
          // name goes horizontally through the middle of it, like the label
          // in the hole of a donut chart.
          if (Number.isNaN(angle)) {
            // The hub's name runs across the middle. Truncated, unlike the
            // radiating ones below: this one DOES have something to collide
            // with — the innermost ring, all the way around it.
            const text = measurer.truncate(label, Math.max(0, w + radialRoom))
            if (text === '') continue
            ctx.save()
            if (revealAlpha < 1) ctx.globalAlpha = revealAlpha
            ctx.textAlign = 'center'
            ctx.fillText(text, cx, cy)
            ctx.restore()
            calls.labels++
            continue
          }
          const offsetFromCentre = Math.max(w, h) / 2 + SECTOR_LABEL_PAD
          // NOT truncated, deliberately — the one label in this renderer that
          // isn't.
          //
          // Every other label sits inside a box, so overflowing it is a
          // visible defect and cutting the text is the lesser harm. A
          // radiating name has no box: it points outward into open space, and
          // consecutive names on a ring fan APART as they go, so there is
          // nothing for it to overlap. What it could be cut against is the
          // layout's world-unit reserve — but labels are drawn at a fixed
          // screen size while that reserve shrinks with the zoom, so bounding
          // by it means every name on the chart collapses to an ellipsis the
          // moment a viewer zooms out far enough to see the whole wheel. Which
          // is the default view. And a radial node is usually a bare marker
          // (see the layout's docblock), so its name is the ONLY thing it
          // carries: "Person …" is not a shortened label, it is a blank one.
          //
          // A host that wants shorter names supplies them through `label`.
          const upright = normaliseUpright(angle)
          const flipped = upright !== angle
          ctx.save()
          if (revealAlpha < 1) ctx.globalAlpha = revealAlpha
          ctx.translate(cx, cy)
          ctx.rotate(upright)
          // The marker's own half-width clears it before the text starts; a
          // flipped label runs the other way, so it is right-aligned at the
          // mirrored offset instead.
          ctx.textAlign = flipped ? 'right' : 'left'
          ctx.fillText(label, flipped ? -offsetFromCentre : offsetFromCentre, 0)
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
        const along = frame.edgeStyle === 'folder' || frame.horizontal ? 'y' : 'x'
        const after = frame.dropMode === 'after'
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
