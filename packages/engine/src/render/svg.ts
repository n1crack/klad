import type { FrameGroups } from './groups.js'
import type { Bounds } from '../types.js'
import type { EdgeStyle, RenderContext2D } from './renderer.js'
import type { Theme } from './theme.js'
import { resolveTheme } from './theme.js'
import {
  bezierControls,
  childEndBox,
  edgeAnchors,
  edgeShapeFor,
  edgeStyleDrawsConnectors,
  hiddenStub,
  LINK_ARROW_END,
  LINK_ARROW_START,
  LINK_CUBIC,
  LINK_LABEL_AT,
  LINK_LABEL_PAD_X,
  LINK_LABEL_PAD_Y,
  LINK_LINE,
  LINK_MOVE,
  LINK_QUAD,
  linkArrowFit,
  linkRingRadius,
  linkMarks,
  linkPaths,
  markLength,
  railPoints,
  stackedStub,
} from './edge-geometry.js'
import type { FrameStack } from './edge-geometry.js'
import { computeNodeFills, inkOn } from './palette.js'
import { HIDDEN_DOT_PX } from './canvas2d.js'
import { isSectorVisible, labelPlacement, lineHeightOf, sectorPath } from './sector.js'
import { TEAM_FLAT_NONE, TEAM_PAD, teamShapes, traceTeamShapes } from './teams.js'
import { GROUP_PAD, GROUP_TITLE } from '../layout/groups.js'
import { createTextMeasurer } from '../text/measure.js'

/**
 * Pure geometry export never touches a canvas. It re-derives its own SVG
 * markup from the same laid-out boxes the Canvas2D backend paints from, so
 * the two stay provably in agreement (see svg.test.ts's "matches the canvas
 * renderer's geometry" suite) without ever reading a pixel back — a
 * rasterized canvas is viewport-cropped and resolution-locked to whatever
 * zoom the user happened to be at; this is neither.
 *
 * Deliberately a SUBSET of `Frame` (renderer.ts): export always covers the
 * whole VISIBLE tree (see `pruneToVisible` — collapsed branches already
 * excluded upstream), never a viewport-cropped slice, so there is no camera,
 * no LOD tier, and none of the transition/ghost/ring/highlight/drag fields a
 * live frame carries. Just geometry, labels, and orientation.
 */
/** What a link's own colour may look like in an export — see `toSVG`. */
const SAFE_COLOUR = /^[#a-zA-Z0-9(),.%\s/+-]+$/

export interface ExportData {
  /**
   * `[x, y, w, h]` per node, world units, length `4 * parent.length`. Must
   * already be final, oriented output — i.e. `layout()` followed by
   * `applyOrientation()` — not the canonical top-down layout `layout()`
   * alone produces. `ChartEngine.getExportData()` supplies this directly
   * from its own post-orientation `boxes`.
   */
  boxes: Float64Array
  /** Parent index per node, -1 for roots, in the same (visible-tree) index space as `boxes`. */
  parent: Int32Array
  /** Label per node, same index space. Never truncated by this module — see `toSVG`'s docblock. */
  labels: readonly string[]
  bounds: Bounds
  /**
   * Same convention as `Frame.horizontal`: true for `lr`/`rl`, selects which
   * axis the connector elbow splits on. Must match the orientation `boxes`
   * was already transformed for — this module does not re-derive it.
   */
  horizontal: boolean
  /**
   * Mirrors `Frame.rtl`. Only the `folder` connector style reads it — see
   * `render/edge-geometry.ts`.
   */
  rtl: boolean
  /** Mirrors `Frame.edgeStyle`: which shape the connectors take. */
  edgeStyle: EdgeStyle
  /** Mirrors `Frame.stack`: which nodes sit in stacked columns. */
  stack?: FrameStack | null
  /** Mirrors `Frame.teamBoxes`. */
  teamBoxes?: boolean
  /** Mirrors `Frame.groups`, at rest. */
  groups?: FrameGroups | null
  /** Mirrors `Frame.sectors` — polar geometry for a sunburst, `null`
   * otherwise. When present, nodes are exported as arc segments rather than
   * rects, and `boxes` is used only for the bounds it already produced. */
  sectors: Float64Array | null
  /** Mirrors `Frame.hasHidden` — 1 per node whose children are all off screen.
   * Exported too: a picture that left the "there is more inside this" marks
   * off would be a picture of a chart nobody is looking at. */
  hasHidden: Uint8Array | null
  /** Mirrors `Frame.branchOf` / `Frame.branchDepth` — the branch structure the
   * palette colours nodes from, or `null` for a layout that doesn't. */
  branchOf: Int32Array | null
  branchDepth: Int32Array | null
  /** Mirrors `Frame.branchShift`. */
  branchShift?: Float32Array | null
  /** Mirrors `Frame.links`. */
  links?: Int32Array | null
  /** Mirrors `Frame.linkArrows`. */
  linkArrows?: Uint8Array | null
  /** Mirrors `Frame.linkLabels`. */
  linkLabels?: readonly (string | null)[] | null
  /** Mirrors `Frame.linkFolded`. */
  linkFolded?: Uint8Array | null
  /** Mirrors `Frame.linkColors`. */
  linkColors?: readonly (string | null)[] | null
}

export interface SvgExportOptions {
  /** World-unit margin around `bounds` so edge strokes and label ascenders/
   * descenders at the very boundary aren't clipped by the viewBox. Default 16. */
  padding?: number
  theme?: Partial<Theme>
}

const DEFAULT_PADDING = 16

/**
 * XML 1.0 forbids most C0 controls outright (only tab/LF/CR survive) and
 * forbids lone surrogates outright — neither has a numeric character
 * reference that makes it legal in text content, so both are removed here
 * rather than escaped. A lone surrogate left in place would round-trip fine
 * through a JS string but produce ill-formed UTF-8 the moment this document
 * is written to a file or a `Blob`, so it is replaced with U+FFFD instead of
 * silently dropped, to keep string length/positioning arguments closer to
 * sane for anything downstream that still tries to reason about it.
 */
function sanitizeXmlText(input: string): string {
  let out = ''
  let changed = false
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      changed = true
      continue
    }
    if (code === 0x7f) {
      changed = true
      continue
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = input.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i]! + input[i + 1]!
        i++
        continue
      }
      out += '�'
      changed = true
      continue
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      out += '�'
      changed = true
      continue
    }
    out += input[i]
  }
  return changed ? out : input
}

const XML_ESCAPE_RE = /[&<>"']/g

function xmlEscapeChar(ch: string): string {
  switch (ch) {
    case '&':
      return '&amp;'
    case '<':
      return '&lt;'
    case '>':
      return '&gt;'
    case '"':
      return '&quot;'
    default:
      return '&apos;'
  }
}

/**
 * Node labels are user data — the ONE place in this library where arbitrary
 * caller-supplied strings reach a markup document. `&`, `<`, `>`, and both
 * quote characters are escaped unconditionally (cheap, and correct in both
 * text content and attribute-value position, even though this module only
 * ever uses it for text content today); see `sanitizeXmlText` for the
 * control-character/surrogate half of this. Getting either half wrong here
 * is an injection bug, not a cosmetic one.
 */
export function escapeXml(input: string): string {
  return sanitizeXmlText(input).replace(XML_ESCAPE_RE, xmlEscapeChar)
}

/**
 * Rounds to hundredths. World units here are ultimately CSS-pixel-ish
 * quantities (they come from caller-supplied `nodeSize`s and spacing), so a
 * raw float64's ~17 significant digits carries no visible information a
 * hundredth doesn't already capture — see `toSVG`'s "Size" docblock for the
 * measured byte cost at 50k nodes this buys back.
 */
function fmt(n: number): string {
  return String(Math.round(n * 100) / 100)
}

/**
 * An elbow is three axis-aligned segments meeting at two bends: `seg0`
 * (leaving the parent) and `seg2` (entering the child) each touch exactly
 * ONE bend, but `segMid` (the crossbar) touches BOTH — so a naive per-corner
 * clamp (`radius <= seg0`, `radius <= seg2`) is not enough on its own: if
 * both bends round INTO `segMid` from opposite ends, the two arcs overshoot
 * and cross exactly when `segMid < 2 * radius`. Halving the `segMid` budget
 * between the two corners (`segMid / 2`) is what prevents that — must match
 * canvas2d.ts's `clampEdgeCornerRadius` exactly, since the export's whole
 * promise is to look like the canvas.
 */
/** Mirrors canvas2d's `ALIGNED`: a child in line with its parent is one straight segment. */
const ALIGNED = 0.5

function clampEdgeCornerRadius(seg0: number, segMid: number, seg2: number, radius: number): number {
  if (radius <= 0) return 0
  const limit = Math.min(seg0, seg2, segMid / 2)
  return radius < limit ? radius : limit
}

/**
 * Builds every connector as ONE batched `<path>` `d` string — a single
 * element regardless of node count, for the same reason canvas2d.ts strokes
 * every edge in one `Path2D`: a 50k-edge document with one `<path>` per
 * element pays per-element parse/layout overhead 50,000 times over for zero
 * visual benefit, since every edge shares the same stroke style anyway.
 *
 * The elbow geometry (`px,py` / `cx,cy` / the horizontal-vs-vertical split
 * on `horizontal`) is copied verbatim from canvas2d.ts's edge-drawing loop —
 * this is the exact thing svg.test.ts's cross-check asserts stays true. That
 * now includes `edgeRadius`: when greater than 0 (and the clamp above hasn't
 * reduced it to 0 for a too-short segment), each bend becomes a quadratic
 * `Q` segment — the SVG equivalent of `quadraticCurveTo` — instead of a
 * hard `L` corner, using the corner point itself as the control point,
 * exactly like the canvas renderer. Iterates the flat index space directly
 * (no recursion), so a 50k-deep chain costs one pass, not one stack frame
 * per level.
 */
/**
 * A rail as path data — canvas2d's `traceRail`, corner for corner: repeated
 * points dropped, straight-through corners skipped, every other corner
 * rounded by at most half of either run meeting it.
 */
function railPath(pts: number[], edgeRadius: number): string {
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
  if (xs.length < 2) return ''
  let d = `M${fmt(xs[0]!)},${fmt(ys[0]!)}`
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
      d += ` L${fmt(xs[q]!)},${fmt(ys[q]!)}`
      continue
    }
    d +=
      ` L${fmt(xs[q]! - (inX / inLen) * r)},${fmt(ys[q]! - (inY / inLen) * r)}` +
      ` Q${fmt(xs[q]!)},${fmt(ys[q]!)} ${fmt(xs[q]! + (outX / outLen) * r)},${fmt(ys[q]! + (outY / outLen) * r)}`
  }
  return d + ` L${fmt(xs[xs.length - 1]!)},${fmt(ys[ys.length - 1]!)}`
}

function buildEdgePath(
  boxes: Float64Array,
  parent: Int32Array,
  horizontal: boolean,
  rtl: boolean,
  frameStyle: EdgeStyle,
  stack: FrameStack | null,
  offsetX: number,
  offsetY: number,
  edgeRadius: number,
  groups: FrameGroups | null,
): string {
  if (!edgeStyleDrawsConnectors(frameStyle)) return ''
  const n = parent.length
  const parts: string[] = []
  const end = new Float64Array(4)
  for (let i = 0; i < n; i++) {
    const p = parent[i]!
    if (p === -1) continue
    const po = p * 4
    // A connector into a group head ends at the group's box.
    const toBox = childEndBox(end, boxes, i, groups)
    const style = edgeShapeFor(frameStyle, stack, i)
    // Same shared anchors the canvas and the culler use — see
    // `render/edge-geometry.ts`. Only the `tiered` elbow's own bend maths is
    // restated below, and svg.test.ts cross-checks it against canvas2d.
    const anchors = edgeAnchors(
      style,
      horizontal,
      rtl,
      boxes[po]!,
      boxes[po + 1]!,
      boxes[po + 2]!,
      boxes[po + 3]!,
      end[0]!,
      end[1]!,
      end[2]!,
      end[3]!,
      toBox,
    )
    if (style === 'rail') {
      const pts = railPoints(anchors, stack!, rtl)
      for (let q = 0; q + 1 < pts.length; q += 2) {
        pts[q] = pts[q]! + offsetX
        pts[q + 1] = pts[q + 1]! + offsetY
      }
      parts.push(railPath(pts, edgeRadius))
      continue
    }
    const px = anchors.px + offsetX
    const py = anchors.py + offsetY
    const cx = anchors.cx + offsetX
    const cy = anchors.cy + offsetY
    if (style === 'spoke') {
      parts.push(`M${fmt(px)},${fmt(py)} L${fmt(cx)},${fmt(cy)}`)
      continue
    }
    if (style === 'bezier') {
      // The same control points canvas2d uses, from the same function — an
      // export whose curve bulged differently would be a different picture.
      const c = bezierControls(anchors, horizontal)
      parts.push(
        `M${fmt(px)},${fmt(py)}` +
          ` C${fmt(c.c1x + offsetX)},${fmt(c.c1y + offsetY)}` +
          ` ${fmt(c.c2x + offsetX)},${fmt(c.c2y + offsetY)}` +
          ` ${fmt(cx)},${fmt(cy)}`,
      )
      continue
    }
    if (style === 'folder') {
      // Mirrors canvas2d's `folder` branch exactly: down the gutter, one bend,
      // then a stub into the child's leading edge.
      const r = Math.min(edgeRadius, Math.abs(cy - py), Math.abs(cx - px))
      if (r <= 0) {
        parts.push(`M${fmt(px)},${fmt(py)} L${fmt(px)},${fmt(cy)} L${fmt(cx)},${fmt(cy)}`)
      } else {
        const dirDown = cy > py ? 1 : -1
        const dirOut = cx > px ? 1 : -1
        parts.push(
          `M${fmt(px)},${fmt(py)}` +
            ` L${fmt(px)},${fmt(cy - dirDown * r)}` +
            ` Q${fmt(px)},${fmt(cy)} ${fmt(px + dirOut * r)},${fmt(cy)}` +
            ` L${fmt(cx)},${fmt(cy)}`,
        )
      }
      continue
    }
    if (horizontal) {
      const midX = (px + cx) / 2
      const r =
        edgeRadius > 0
          ? clampEdgeCornerRadius(Math.abs(midX - px), Math.abs(cy - py), Math.abs(cx - midX), edgeRadius)
          : 0
      if (Math.abs(cy - py) < ALIGNED) {
        parts.push(`M${fmt(px)},${fmt(py)} L${fmt(cx)},${fmt(cy)}`)
      } else if (r <= 0) {
        parts.push(
          `M${fmt(px)},${fmt(py)} L${fmt(midX)},${fmt(py)} L${fmt(midX)},${fmt(cy)} L${fmt(cx)},${fmt(cy)}`,
        )
      } else {
        const dir0 = midX > px ? 1 : -1
        const dirMid = cy > py ? 1 : -1
        const dir2 = cx > midX ? 1 : -1
        parts.push(
          `M${fmt(px)},${fmt(py)}` +
            ` L${fmt(midX - dir0 * r)},${fmt(py)}` +
            ` Q${fmt(midX)},${fmt(py)} ${fmt(midX)},${fmt(py + dirMid * r)}` +
            ` L${fmt(midX)},${fmt(cy - dirMid * r)}` +
            ` Q${fmt(midX)},${fmt(cy)} ${fmt(midX + dir2 * r)},${fmt(cy)}` +
            ` L${fmt(cx)},${fmt(cy)}`,
        )
      }
    } else {
      const midY = (py + cy) / 2
      const r =
        edgeRadius > 0
          ? clampEdgeCornerRadius(Math.abs(midY - py), Math.abs(cx - px), Math.abs(cy - midY), edgeRadius)
          : 0
      if (Math.abs(cx - px) < ALIGNED) {
        parts.push(`M${fmt(px)},${fmt(py)} L${fmt(cx)},${fmt(cy)}`)
      } else if (r <= 0) {
        parts.push(
          `M${fmt(px)},${fmt(py)} L${fmt(px)},${fmt(midY)} L${fmt(cx)},${fmt(midY)} L${fmt(cx)},${fmt(cy)}`,
        )
      } else {
        const dir0 = midY > py ? 1 : -1
        const dirMid = cx > px ? 1 : -1
        const dir2 = cy > midY ? 1 : -1
        parts.push(
          `M${fmt(px)},${fmt(py)}` +
            ` L${fmt(px)},${fmt(midY - dir0 * r)}` +
            ` Q${fmt(px)},${fmt(midY)} ${fmt(px + dirMid * r)},${fmt(midY)}` +
            ` L${fmt(cx - dirMid * r)},${fmt(midY)}` +
            ` Q${fmt(cx)},${fmt(midY)} ${fmt(cx)},${fmt(midY + dir2 * r)}` +
            ` L${fmt(cx)},${fmt(cy)}`,
        )
      }
    }
  }
  return parts.join(' ')
}

/**
 * A `RenderContext2D` that records path commands as SVG path data instead of
 * painting them.
 *
 * This exists so the sunburst's sector outline has exactly ONE implementation.
 * The alternative — writing the arcs a second time in SVG syntax — is the
 * classic way an export drifts from what is on screen: the two are written to
 * match, then one gets a fix the other doesn't, and nobody notices until
 * someone prints a chart. `sectorPath` is handed this recorder and the result
 * is, by construction, the same shape the canvas draws.
 *
 * Only the four path methods are real. Everything else on the interface is a
 * no-op or a discarded property, and never called: `sectorPath` touches
 * nothing else, and this object never leaves this module.
 */
function createPathRecorder(): RenderContext2D & { data(): string } {
  const parts: string[] = []
  let cursorX = 0
  let cursorY = 0
  const noop = (): void => {}
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    shadowColor: '',
    shadowBlur: 0,
    lineCap: '',
    lineJoin: '',
    font: '',
    globalAlpha: 1,
    textBaseline: '',
    textAlign: '',
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    rotate: noop,
    setTransform: noop,
    clearRect: noop,
    beginPath: () => {
      parts.length = 0
    },
    moveTo(x, y) {
      cursorX = x
      cursorY = y
      parts.push(`M${fmt(x)},${fmt(y)}`)
    },
    lineTo(x, y) {
      cursorX = x
      cursorY = y
      parts.push(`L${fmt(x)},${fmt(y)}`)
    },
    arc(x, y, radius, startAngle, endAngle, counterclockwise) {
      // SVG has no "sweep from angle to angle" — only "arc to this point" —
      // so the endpoints are resolved here and the two flags derived from the
      // sweep. A sweep of a full turn cannot be one `A` command (its start and
      // end points coincide, which SVG treats as a no-op), so it is emitted as
      // two half-turns.
      const ccw = counterclockwise === true
      let sweep = endAngle - startAngle
      if (ccw && sweep > 0) sweep -= Math.PI * 2
      if (!ccw && sweep < 0) sweep += Math.PI * 2
      const sweepFlag = sweep > 0 ? 1 : 0
      const at = (a: number): [number, number] => [x + radius * Math.cos(a), y + radius * Math.sin(a)]
      const [sx, sy] = at(startAngle)
      // `sectorPath` always moves or lines to the arc's start before calling
      // this, except on the full-circle path where it moves to (x + r, y) —
      // which is angle 0. Emit a line only when the recorder is genuinely
      // somewhere else, so no zero-length segment lands in the data.
      if (Math.abs(sx - cursorX) > 1e-9 || Math.abs(sy - cursorY) > 1e-9) {
        parts.push(`L${fmt(sx)},${fmt(sy)}`)
      }
      if (Math.abs(sweep) >= Math.PI * 2 - 1e-9) {
        const [mx, my] = at(startAngle + (sweep > 0 ? Math.PI : -Math.PI))
        parts.push(`A${fmt(radius)},${fmt(radius)} 0 0 ${sweepFlag} ${fmt(mx)},${fmt(my)}`)
        parts.push(`A${fmt(radius)},${fmt(radius)} 0 0 ${sweepFlag} ${fmt(sx)},${fmt(sy)}`)
        cursorX = sx
        cursorY = sy
        return
      }
      const [ex, ey] = at(endAngle)
      const largeArc = Math.abs(sweep) > Math.PI ? 1 : 0
      parts.push(`A${fmt(radius)},${fmt(radius)} 0 ${largeArc} ${sweepFlag} ${fmt(ex)},${fmt(ey)}`)
      cursorX = ex
      cursorY = ey
    },
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    setLineDash: noop,
    lineDashOffset: 0,
    roundRect: noop,
    rect: noop,
    closePath: () => {
      parts.push('Z')
    },
    fill: noop,
    stroke: noop,
    fillText: noop,
    measureText: () => ({ width: 0 }),
    data: () => parts.join(' '),
  }
}

/**
 * Rough text width, for the export's own "does this label fit its sector"
 * decision.
 *
 * The live renderer asks the canvas to measure; this module has no canvas and
 * deliberately takes no measurer (see `toSVG`'s docblock — it never truncates,
 * because a truncation baked into an export is permanent and the consumer may
 * be rendering at a size this code cannot know). But a sunburst NEEDS the
 * fit/skip decision, or the export gets labels sprawling across rings that the
 * canvas correctly left out.
 *
 * So the export skips on an estimate rather than truncating on a measurement:
 * 0.55em per character is a reasonable mean advance width for a UI sans at
 * text sizes. It errs toward dropping a borderline label rather than emitting
 * one that overflows, which is the right way for an estimate to be wrong here.
 */
function estimateWidth(text: string, font: string): number {
  const match = /(\d+(?:\.\d+)?)px/.exec(font)
  const size = match === null ? 14 : Number.parseFloat(match[1]!)
  return text.length * size * 0.55
}

/**
 * Serializes the same laid-out boxes the Canvas2D backend draws from into a
 * standalone SVG document string: vector, resolution-independent, real
 * `<text>` (selectable and searchable), clean at any print size. Never reads
 * a canvas pixel — see the module docblock.
 *
 * **Text is never truncated.** Canvas truncation exists because a fixed
 * screen-pixel budget at a given zoom is real: `text/measure.ts` binary-
 * searches for the longest prefix that fits, because the alternative is
 * text spilling out over neighbouring cards on screen. None of that applies
 * to an export — there is no zoom, and the document is meant to be
 * inspected, not fit into a viewport — so truncating here would DESTROY
 * data (a person's actual name, cut down to "Alexandr…") for a screen-space
 * problem that doesn't exist in a vector document. The label is rendered in
 * full, positioned exactly like the canvas does it (left edge + `labelPadding`,
 * vertical box centre). A label wider than its box is therefore visually
 * honest: it can overlap a neighbour, which is the correct signal that the
 * caller's `nodeSize` is too small for its content, rather than a silently
 * eaten ellipsis that hides the same problem. Nothing here clips it to the
 * box, because that would reintroduce the same "some of the text is simply
 * gone" failure mode one layer down (a `clip-path` still means the browser's
 * find-in-page / a screen reader over exported HTML would see full text
 * while the print/PNG output silently loses characters — the two forms
 * would disagree). Overflow is a layout-tuning signal, not something export
 * papers over.
 *
 * **Size.** Every node contributes one `<rect>` and, when it has a label,
 * one `<text>`; every non-root node contributes one connector segment
 * batched into the single shared `<path>`. Measured on a synthetic 50,000-
 * node tree (see svg.bench.test.ts): output is on the order of single-digit
 * MB of UTF-8 text and serializes in well under a second — see the bench
 * test's logged numbers for the exact figures on this machine. That is a
 * big string to build and hand to `Blob`/a data URI/an iframe's `srcdoc`,
 * but it is a single synchronous string-building pass over flat arrays (no
 * recursion, no per-node allocation beyond the strings themselves), so nothing
 * here is a candidate for streaming — there's no natural chunk boundary a
 * consumer could act on before the whole tree is visited anyway, since the
 * `viewBox`/root `<svg>` dimensions depend on `bounds`, which are already
 * known up front. If a caller's tree is large enough that the resulting
 * string itself becomes the bottleneck (not just building it), the fix is a
 * caller-side cap on which subtree gets exported, not a change in here.
 */
export function toSVG(data: ExportData, opts: SvgExportOptions = {}): string {
  const { boxes, parent, labels, bounds } = data
  const horizontal = data.horizontal
  const theme = resolveTheme(opts.theme)
  const padding = opts.padding ?? DEFAULT_PADDING
  const n = parent.length

  const offsetX = padding - bounds.minX
  const offsetY = padding - bounds.minY
  const width = Math.max(0, bounds.maxX - bounds.minX) + padding * 2
  const height = Math.max(0, bounds.maxY - bounds.minY) + padding * 2

  // Only on a rectangular chart, as on the canvas.
  const groups = data.sectors == null ? (data.groups ?? null) : null
  const edgePath = buildEdgePath(
    boxes,
    parent,
    horizontal,
    data.rtl,
    data.edgeStyle,
    data.stack ?? null,
    offsetX,
    offsetY,
    theme.edgeCornerRadius,
    groups,
  )

  const sectors = data.sectors
  const fills =
    data.branchOf !== null && data.branchDepth !== null
      ? computeNodeFills(
          n,
          data.branchOf,
          data.branchDepth,
          theme.palette,
          theme.paletteOther,
          theme.hubFill,
          data.branchShift ?? null,
          theme.paletteDrift,
        )
      : null

  /** Strips the two characters that could break out of an attribute or a
   * `<style>` block. Everything written through it is a theme token, i.e. the
   * consumer's own string. */
  const css = (value: string | number): string => String(value).replace(/[<>]/g, '')

  // Group boxes, outer before inner, as the canvas draws them. A title, unlike
  // a label, IS cut to fit: a label that overflows says `nodeSize` is too
  // small, and the host can fix that; a group's box is as wide as its people,
  // and a title running past it lands on someone else's card. Cut on the
  // same estimate the label check uses — see `estimateWidth`.
  let groupPart = ''
  if (groups !== null) {
    const titleFit = createTextMeasurer({ measureWidth: (t) => estimateWidth(t, theme.groupTitleFont) })
    const shape = [0, 0, 0, 0, TEAM_FLAT_NONE]
    for (let s = 0; s < groups.count; s++) {
      const o = s * 4
      const x = groups.boxes[o]!
      const y = groups.boxes[o + 1]!
      const w = groups.boxes[o + 2]!
      const alpha = groups.alpha[s] ?? 1
      const opacity = alpha < 1 ? ` opacity="${fmt(alpha)}"` : ''
      const style = groups.styles[s] ?? null
      const fill = style?.fill ?? theme.groupFill
      const stroke = style?.stroke ?? theme.groupStroke
      if (fill !== 'transparent' || stroke !== 'transparent') {
        let d = ''
        shape[0] = x
        shape[1] = y
        shape[2] = w
        shape[3] = groups.boxes[o + 3]!
        traceTeamShapes(
          {
            moveTo: (px, py) => void (d += `M${fmt(px)} ${fmt(py)}`),
            lineTo: (px, py) => void (d += `L${fmt(px)} ${fmt(py)}`),
            quadraticCurveTo: (cx, cy, px, py) => void (d += `Q${fmt(cx)} ${fmt(cy)} ${fmt(px)} ${fmt(py)}`),
            closePath: () => void (d += 'Z'),
          },
          shape,
          theme.cornerRadius + GROUP_PAD,
          (v) => v + offsetX,
          (v) => v + offsetY,
        )
        groupPart += `<path fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}"${opacity} d="${d}"/>`
      }
      const title = titleFit.truncate(groups.titles[s] ?? '', Math.max(0, w - GROUP_PAD * 2))
      const titleColour = style?.titleColor
      if (title !== '' && (titleColour ?? theme.groupTitle) !== 'transparent') {
        const tx = (data.rtl ? x + w - GROUP_PAD : x + GROUP_PAD) + offsetX
        const ty = y + GROUP_PAD + GROUP_TITLE / 2 + offsetY
        groupPart +=
          `<text class="g"${titleColour === undefined ? '' : ` fill="${escapeXml(titleColour)}"`}` +
          `${data.rtl ? ' text-anchor="end"' : ''}${opacity}` +
          ` x="${fmt(tx)}" y="${fmt(ty)}">${escapeXml(title)}</text>`
      }
    }
  }

  // A box behind each team, as the canvas draws it — see `teamShapes`.
  let teamPart = ''
  if (data.teamBoxes === true && sectors === null && theme.teamFill !== 'transparent') {
    let d = ''
    traceTeamShapes(
      {
        moveTo: (x, y) => void (d += `M${fmt(x)} ${fmt(y)}`),
        lineTo: (x, y) => void (d += `L${fmt(x)} ${fmt(y)}`),
        quadraticCurveTo: (cx, cy, x, y) => void (d += `Q${fmt(cx)} ${fmt(cy)} ${fmt(x)} ${fmt(y)}`),
        closePath: () => void (d += 'Z'),
      },
      teamShapes(data.boxes, data.parent, data.stack ?? null, data.horizontal, data.rtl),
      theme.cornerRadius + TEAM_PAD,
      (x) => x + offsetX,
      (y) => y + offsetY,
    )
    if (d.length > 0) teamPart = `<path fill="${escapeXml(theme.teamFill)}" d="${d}"/>`
  }

  /**
   * The connectors, as one `<path>` normally and one per COLOUR when the theme
   * paints them by branch — the same grouping the canvas does, for the same
   * reason (see `Theme.edgeBranchColours`), so the export keeps matching what
   * is on screen.
   *
   * An inline `style` rather than a `stroke` attribute: `.e` in the stylesheet
   * above sets a stroke, and a stylesheet rule beats a presentation attribute
   * however specific the attribute looks. Inline style beats both.
   */
  const edgeParts: string[] = []
  if (fills !== null && theme.edgeBranchColours) {
    const byColour = new Map<string, number[]>()
    for (let i = 0; i < n; i++) {
      if (parent[i]! === -1) continue
      const colour = fills[i] ?? theme.edgeStroke
      const bucket = byColour.get(colour)
      if (bucket === undefined) byColour.set(colour, [i])
      else bucket.push(i)
    }
    for (const [colour, bucket] of byColour) {
      const only = new Int32Array(parent.length).fill(-1)
      for (const i of bucket) only[i] = parent[i]!
      const path = buildEdgePath(
        boxes,
        only,
        horizontal,
        data.rtl,
        data.edgeStyle,
        data.stack ?? null,
        offsetX,
        offsetY,
        theme.edgeCornerRadius,
        groups,
      )
      if (path.length > 0) {
        edgeParts.push(`<path class="e" style="stroke:${css(colour)}" d="${path}"/>`)
      }
    }
  } else if (edgePath.length > 0) {
    edgeParts.push(`<path class="e" d="${edgePath}"/>`)
  }

  const radiusAttr = theme.cornerRadius > 0 ? ` rx="${fmt(theme.cornerRadius)}"` : ''
  const nodeParts: string[] = []
  if (sectors !== null) {
    // Sectors carry their own fill (the branch palette), so each is its own
    // element rather than sharing the `.n` class's single colour. The stroke
    // is the surface-coloured gap, exactly as on the canvas.
    const recorder = createPathRecorder()
    for (let i = 0; i < n; i++) {
      const s = i * 6
      const r0 = sectors[s + 2]!
      const r1 = sectors[s + 3]!
      const a0 = sectors[s + 4]!
      const a1 = sectors[s + 5]!
      // Collapsed sectors — out of focus, or past the last ring — have no
      // extent. They exist in the layout so the live chart has something to
      // animate; an export is a still, and an empty path in it is just bytes.
      if (!isSectorVisible(r0, r1, a0, a1)) continue
      recorder.beginPath()
      sectorPath(
        recorder,
        sectors[s]! + offsetX,
        sectors[s + 1]! + offsetY,
        r0,
        r1,
        a0,
        a1,
        theme.sectorRadius,
      )
      const fill = fills === null ? theme.nodeFill : (fills[i] ?? theme.nodeFill)
      nodeParts.push(`<path class="s" fill="${escapeXml(fill)}" d="${recorder.data()}"/>`)
    }
  } else {
    for (let i = 0; i < n; i++) {
      const o = i * 4
      const x = fmt(boxes[o]! + offsetX)
      const y = fmt(boxes[o + 1]! + offsetY)
      const w = fmt(boxes[o + 2]!)
      const h = fmt(boxes[o + 3]!)
      const fill = fills === null ? '' : ` fill="${escapeXml(fills[i] ?? theme.nodeFill)}"`
      nodeParts.push(`<rect class="n" x="${x}" y="${y}" width="${w}" height="${h}"${radiusAttr}${fill}/>`)
    }
  }

  // "There is more inside this" — see `Frame.hasHidden`. Emitted with the
  // nodes, before the labels, so it sits over its own segment and under the
  // text, exactly as on the canvas.
  const hidden = theme.hiddenMark ? data.hasHidden : null
  if (hidden !== null && sectors !== null) {
    for (let i = 0; i < n; i++) {
      if (hidden[i] !== 1) continue
      const s = i * 6
      const r0 = sectors[s + 2]!
      const r1 = sectors[s + 3]!
      const a0 = sectors[s + 4]!
      const a1 = sectors[s + 5]!
      if (!isSectorVisible(r0, r1, a0, a1)) continue
      const inset = Math.min(4, (r1 - r0) * 0.28)
      if (inset < 1.5) continue
      const recorder = createPathRecorder()
      recorder.beginPath()
      const r = r1 - inset
      const cx = sectors[s]! + offsetX
      const cy = sectors[s + 1]! + offsetY
      recorder.moveTo(cx + r * Math.cos(a0), cy + r * Math.sin(a0))
      recorder.arc(cx, cy, r, a0, a1, false)
      const ink =
        fills === null ? theme.labelColour : inkOn(fills[i]!, theme.labelColour, theme.labelColourInverse)
      nodeParts.push(`<path class="h" stroke="${escapeXml(ink)}" d="${recorder.data()}"/>`)
    }
  } else if (hidden !== null) {
    // Rectangular: the same stub-and-dot the canvas draws. An export is at
    // 1:1, so the canvas's SCREEN-pixel lengths are world units here — which
    // is exactly the size the canvas draws them at a zoom of 1.
    for (let i = 0; i < n; i++) {
      if (hidden[i] !== 1) continue
      const o = i * 4
      const stack = data.stack != null && (data.stack.kinds[i] ?? 0) !== 0 ? data.stack : null
      const stub: { x: number; y: number; dx: number; dy: number; room?: number } | null = stack
        ? stackedStub(data.rtl, boxes[o]!, boxes[o + 1]!, boxes[o + 2]!, boxes[o + 3]!, stack)
        : hiddenStub(
            data.edgeStyle,
            data.horizontal,
            data.rtl,
            boxes[o]!,
            boxes[o + 1]!,
            boxes[o + 2]!,
            boxes[o + 3]!,
          )
      if (stub === null) continue
      const sx = stub.x + offsetX
      const sy = stub.y + offsetY
      // Zoom 1, for the same reason as the lengths above.
      const len = markLength(stub.room, 1)
      const ex = sx + stub.dx * len
      const ey = sy + stub.dy * len
      const ink = escapeXml(theme.edgeStroke)
      nodeParts.push(
        `<path class="hs" stroke="${ink}" d="M${fmt(sx)} ${fmt(sy)}L${fmt(ex)} ${fmt(ey)}"/>` +
          `<circle class="hd" fill="${ink}"` +
          ` cx="${fmt(ex)}" cy="${fmt(ey)}" r="${fmt(HIDDEN_DOT_PX)}"/>`,
      )
    }
  }

  // Extra links, between the shapes and the labels as on the canvas — see
  // `Frame.links`. One path for all of them, since they share one look.
  let linkD = ''
  let linkHeads = ''
  let linkRings = ''
  let linkOwn = ''
  let linkLabelParts = ''
  const links = data.links
  if (links != null) {
    const arrowAt = (x: number, y: number, dx: number, dy: number, leg: number): string => {
      const head = linkArrowFit(theme.linkWidth, leg)
      const tx = x + offsetX
      const ty = y + offsetY
      const bx = tx - dx * head
      const by = ty - dy * head
      const w = head * 0.45
      return `M${fmt(tx)} ${fmt(ty)}L${fmt(bx - dy * w)} ${fmt(by + dx * w)}L${fmt(bx + dy * w)} ${fmt(by - dx * w)}Z`
    }
    const lineHeight = lineHeightOf(theme.linkLabelFont)
    const { paths, slots } = linkPaths(
      boxes,
      data.parent,
      sectors,
      links,
      data.edgeStyle,
      data.horizontal,
      data.rtl,
      data.stack?.kinds ?? null,
    )
    for (let p = 0; p < paths.length; p++) {
      const d = paths[p]!
      let pathD = ''
      for (let j = 0; j < d.length;) {
        const op = d[j]!
        const n = op === LINK_CUBIC ? 3 : op === LINK_QUAD ? 2 : 1
        pathD += op === LINK_MOVE ? 'M' : op === LINK_LINE ? 'L' : op === LINK_QUAD ? 'Q' : 'C'
        for (let q = 0; q < n; q++) {
          if (q > 0) pathD += ' '
          pathD += `${fmt(d[j + 1 + q * 2]! + offsetX)} ${fmt(d[j + 2 + q * 2]! + offsetY)}`
        }
        j += 1 + n * 2
      }
      // A link with its own `color` gets its own elements, coloured inline —
      // an inline style, because the class rules would beat an attribute.
      // Only something shaped like a colour — `#hex`, a name, `rgb(…)` — goes
      // into the style: a `;` or `url(` would let a caller's string add rules
      // of its own, so anything else falls back to the theme's colour.
      const own = data.linkColors?.[p] ?? null
      const ink = own === null || !SAFE_COLOUR.test(own) || /url/i.test(own) ? null : escapeXml(own)
      let heads = ''
      if (ink === null) linkD += pathD
      else linkOwn += `<path class="k" style="stroke:${ink}" d="${pathD}"/>`
      // Arrowheads and the label, as the canvas draws them — see `linkMarks`.
      const fold = data.linkFolded?.[p] ?? 0
      const flags = (data.linkArrows?.[p] ?? 0) & ~fold
      const text = data.linkLabels?.[p] ?? null
      if (flags !== 0 || fold !== 0 || (text != null && text !== '')) {
        const m = linkMarks(d, LINK_LABEL_AT[slots[p]! % LINK_LABEL_AT.length])
        if (flags & LINK_ARROW_END) heads += arrowAt(m.ex, m.ey, m.edx, m.edy, m.eLeg)
        if (flags & LINK_ARROW_START) heads += arrowAt(m.sx, m.sy, m.sdx, m.sdy, m.sLeg)
        if (ink === null) linkHeads += heads
        else if (heads.length > 0) linkOwn += `<path class="ka" style="fill:${ink}" d="${heads}"/>`
        const ring = linkRingRadius(theme.linkWidth)
        // Just outside the box, touching it, as on the canvas.
        const ringAt = (x: number, y: number, dx: number, dy: number): string =>
          `<circle class="kr"${ink === null ? '' : ` style="stroke:${ink}"`}` +
          ` cx="${fmt(x - dx * ring + offsetX)}" cy="${fmt(y - dy * ring + offsetY)}" r="${fmt(ring)}"/>`
        if (fold & LINK_ARROW_END) linkRings += ringAt(m.ex, m.ey, m.edx, m.edy)
        if (fold & LINK_ARROW_START) linkRings += ringAt(m.sx, m.sy, m.sdx, m.sdy)
        if (text != null && text !== '') {
          const w = estimateWidth(text, theme.linkLabelFont) + LINK_LABEL_PAD_X * 2
          const h = lineHeight + LINK_LABEL_PAD_Y * 2
          const cx = m.mx + offsetX
          const cy = m.my + offsetY
          linkLabelParts +=
            `<rect class="kp"${ink === null ? '' : ` style="stroke:${ink}"`} x="${fmt(cx - w / 2)}" y="${fmt(cy - h / 2)}" width="${fmt(w)}" height="${fmt(h)}"` +
            ` rx="${fmt(h / 2)}"/>` +
            `<text class="kl" text-anchor="middle" x="${fmt(cx)}" y="${fmt(cy)}">${escapeXml(text)}</text>`
        }
      }
    }
  }
  const linkPart =
    (linkD.length > 0 ? `<path class="k" d="${linkD}"/>` : '') +
    (linkHeads.length > 0 ? `<path class="ka" d="${linkHeads}"/>` : '') +
    linkOwn +
    linkRings +
    linkLabelParts

  const labelParts: string[] = []
  if (sectors !== null) {
    // Same placement function the canvas uses, so a label that is drawn on
    // screen is drawn here and one that is skipped is skipped here — see
    // `labelPlacement`, and `estimateWidth` for the one thing this path has to
    // decide without a text measurer.
    const lineHeight = lineHeightOf(theme.labelFont)
    for (let i = 0; i < n; i++) {
      const label = labels[i]
      if (label === undefined || label === '') continue
      const s = i * 6
      const place = labelPlacement(
        sectors[s + 2]!,
        sectors[s + 3]!,
        sectors[s + 4]!,
        sectors[s + 5]!,
        lineHeight,
      )
      if (place === null) continue
      if (estimateWidth(label, theme.labelFont) > place.maxWidth) continue
      const cx = sectors[s]! + offsetX + place.x
      const cy = sectors[s + 1]! + offsetY + place.y
      const ink =
        fills === null ? theme.labelColour : inkOn(fills[i]!, theme.labelColour, theme.labelColourInverse)
      const rot = place.angle === 0 ? '' : ` rotate(${fmt((place.angle * 180) / Math.PI)})`
      labelParts.push(
        `<text class="l" text-anchor="middle" fill="${escapeXml(ink)}"` +
          ` transform="translate(${fmt(cx)},${fmt(cy)})${rot}">${escapeXml(label)}</text>`,
      )
    }
  } else {
    for (let i = 0; i < n; i++) {
      const label = labels[i]
      if (label === undefined || label === '') continue
      const o = i * 4
      const x = fmt(boxes[o]! + offsetX + theme.labelPadding)
      const y = fmt(boxes[o + 1]! + offsetY + boxes[o + 3]! / 2)
      labelParts.push(`<text class="l" x="${x}" y="${y}">${escapeXml(label)}</text>`)
    }
  }

  // Theme strings land inside a <style> element, where XML escaping does not
  // apply — a value containing `</style>` would close the element and escape into
  // markup. Treating the theme as trusted developer config is tempting, but a
  // theme is exactly the kind of thing that gets built from a colour picker or a
  // per-tenant row in a database. No valid colour or font shorthand contains an
  // angle bracket, so dropping them costs nothing and removes the hole.
  const style =
    `.n{fill:${css(theme.nodeFill)};stroke:${css(theme.nodeStroke)};stroke-width:${css(theme.nodeStrokeWidth)}}` +
    // Sectors carry their own `fill` attribute (per-branch), so the class only
    // supplies the gap between them — the surface showing through, matching
    // the canvas. `stroke-linejoin: round` keeps the corners where a wedge's
    // two straight sides meet its arcs from spiking outward at narrow angles.
    `.s{stroke:${css(theme.surface)};stroke-width:${css(theme.sectorGap)};stroke-linejoin:round}` +
    `.h{fill:none;stroke-width:1.5;opacity:0.55}` +
    // The rectangular mark, at the canvas's own alpha for it. Its own classes
    // rather than `.h`: that rule's `fill:none` would beat the dot's own
    // `fill` attribute (a stylesheet always does), leaving a hollow ring where
    // the canvas draws a solid dot.
    `.hs{fill:none;stroke-width:1.5;opacity:0.75}` +
    `.hd{stroke:none;opacity:0.75}` +
    `.e{fill:none;stroke:${css(theme.edgeStroke)};stroke-width:${css(theme.edgeWidth)};` +
    `stroke-linecap:round;stroke-linejoin:round}` +
    // Only when there is a link to style: a chart without any should export
    // exactly as it did before links existed.
    (linkPart.length > 0
      ? `.k{fill:none;stroke:${css(theme.linkStroke)};stroke-width:${css(theme.linkWidth)};` +
        `stroke-dasharray:${theme.linkDash.length > 0 ? theme.linkDash.map((d) => css(d)).join(' ') : 'none'}}` +
        `.ka{fill:${css(theme.linkStroke)};stroke:none}` +
        `.kr{fill:${css(theme.surface)};stroke:${css(theme.linkStroke)};stroke-width:${css(theme.linkWidth)}}` +
        `.kp{fill:${css(theme.surface)};stroke:${css(theme.linkStroke)};stroke-width:1}` +
        `.kl{fill:${css(theme.labelColour)};font:${css(theme.linkLabelFont)};dominant-baseline:middle}`
      : '') +
    `.l{fill:${css(theme.labelColour)};font:${css(theme.labelFont)};dominant-baseline:middle}` +
    (groupPart.length > 0
      ? `.g{fill:${css(theme.groupTitle)};font:${css(theme.groupTitleFont)};dominant-baseline:middle}`
      : '')

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(width)} ${fmt(height)}"` +
    ` width="${fmt(width)}" height="${fmt(height)}">` +
    `<style>${style}</style>` +
    groupPart +
    teamPart +
    edgeParts.join('') +
    nodeParts.join('') +
    linkPart +
    labelParts.join('') +
    `</svg>`
  )
}
