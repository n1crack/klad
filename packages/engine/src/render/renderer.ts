import type { FrameGroups } from './groups.js'
import type { DropMode } from '../drag/drop-target.js'
import type { FrameStack } from './edge-geometry.js'
import type { Camera } from '../viewport.js'
import type { LodTier } from './lod.js'
import type { Theme } from './theme.js'

/**
 * The slice of the canvas 2D API this renderer uses, declared structurally.
 * `packages/engine` compiles with `types: []` and `lib: ["ES2023"]`, so it has no
 * `lib.dom` — and it must not gain one, because that would also make `window`
 * and `document` resolvable inside worker-bound code. A real `HTMLCanvasElement`
 * and an `OffscreenCanvas` both satisfy these shapes.
 */
export interface RenderContext2D {
  /**
   * Widened to `unknown` deliberately. The real DOM type is
   * `string | CanvasGradient | CanvasPattern`; declaring `string` here would make
   * an actual `CanvasRenderingContext2D` fail to satisfy this interface, which
   * defeats the point of describing it structurally. These are only ever written
   * to, never read, so `unknown` costs nothing.
   */
  fillStyle: unknown
  strokeStyle: unknown
  lineWidth: number
  /**
   * The halo under a highlighted path — see `Theme.edgeHighlightGlow`. Widened
   * to `unknown` for the same reason `fillStyle` is: the DOM type accepts more
   * than a string, and these are only ever written.
   *
   * Both are context state that outlives the call that sets them, so the
   * renderer clears them the moment the glow is drawn; every backend that
   * implements this interface has to honour that or the nodes and labels
   * drawn afterwards wear the halo too.
   */
  shadowColor: unknown
  shadowBlur: number
  /** `'butt' | 'round' | 'square'` and `'miter' | 'round' | 'bevel'`, widened
   * for the same reason `fillStyle` is. Set once per frame for the connector
   * passes — see the `lineCap` write in `canvas2d.ts`. */
  lineCap: string
  lineJoin: string
  font: string
  globalAlpha: number
  /** Keeps a line off the stretch between the view's edge and its
   * off-screen arrow — see `clipOffArrowTails`. Optional so a recording
   * context can omit it and simply draw the arrow over the line. */
  clip?(fillRule?: 'nonzero' | 'evenodd'): void
  textBaseline: string
  /** `'left' | 'center' | 'right'` — widened for the same reason `fillStyle`
   * is. Sector labels are centred on a point rather than inset from
   * a box edge, so they set this; every rectangular layout leaves it alone. */
  textAlign: string
  save(): void
  restore(): void
  scale(x: number, y: number): void
  translate(x: number, y: number): void
  /** Radians, clockwise. Used to turn a label to follow the geometry under it —
   * a sunburst's along-the-arc labels. Always inside a `save()`/`restore()` pair. */
  rotate(angle: number): void
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  clearRect(x: number, y: number, w: number, h: number): void
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  /** Used to trace a sunburst sector's two arcs. `counterclockwise` is what
   * lets the inner arc run back the other way so the sector closes into a
   * single ring segment rather than a bow tie. */
  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void
  closePath(): void
  /** Used to round the two bends of a connector elbow when `theme.edgeCornerRadius` is
   * greater than 0 — see canvas2d.ts's edge-drawing loop. */
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void
  /** When present, what the elbow's bends are actually drawn with: a true
   * circular arc from the current point, through the corner, ending on the way
   * to `(x2, y2)`. Optional so a minimal context can do without it; the bends
   * then fall back to `quadraticCurveTo`. See canvas2d.ts's `bend`. */
  arcTo?(x1: number, y1: number, x2: number, y2: number, radius: number): void
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void
  setLineDash(segments: number[]): void
  lineDashOffset: number
  roundRect(x: number, y: number, w: number, h: number, radii: number): void
  rect(x: number, y: number, w: number, h: number): void
  fill(): void
  stroke(): void
  fillText(text: string, x: number, y: number): void
  measureText(text: string): { width: number }
  /**
   * Blits a cached bitmap. Optional: only the canvas renderer has bitmaps to
   * blit (an offscreen canvas made by the renderer itself — hence `unknown`, so
   * the DOM's own `drawImage` signature satisfies this one), and it uses this
   * for the dot grid (see `canvas2d.ts`); a context
   * without it — the SVG export's recorder, a test double — gets the grid
   * drawn dot by dot instead, which is the same picture.
   */
  drawImage?(image: unknown, dx: number, dy: number, dw: number, dh: number): void
}

export interface RenderSurface {
  width: number
  height: number
  getContext(id: '2d'): RenderContext2D | null
}

/**
 * How a connector between a parent and child is shaped. One per layout — see
 * `layout/index.ts`'s `edgeStyleForLayout` — because the elbow that reads
 * correctly on a tiered chart reads as a mistake on a file list and as noise
 * on a wheel.
 *
 *  - `tiered`   — the orthogonal elbow of the 1.0 chart: out of the parent's
 *                 bottom (or side) edge, across, and into the child's top. The
 *                 only style that honours `Frame.horizontal`.
 *  - `folder`   — the file-explorer spine: straight down the gutter under the
 *                 parent, then a short stub right into each child's left edge.
 *  - `spoke`    — a straight line from the parent's centre to the child's.
 *                 No layout asks for it; a chart opts in with
 *                 `edgeStyle: 'spoke'`.
 *  - `bezier`   — the same two ends as `tiered`, joined by a curve instead of
 *                 an elbow. No layout asks for it; it is there for a chart
 *                 that wants a softer line than a right angle, and it honours
 *                 `Frame.horizontal` the way `tiered` does.
 *  - `none`     — no connectors at all. A sunburst's sectors are already
 *                 adjacent to their parent's; a line between them would draw a
 *                 relationship the geometry has already stated.
 */
export type EdgeStyle = 'tiered' | 'folder' | 'spoke' | 'bezier' | 'none'

/** Everything the renderer needs for one frame. Nothing is derived internally. */
export interface Frame {
  /** [x, y, w, h] per node, in world units. */
  boxes: Float64Array
  /** Parent index per node, -1 for roots. Used to draw connectors. */
  parent: Int32Array
  /**
   * Node indices to draw. `visible[0, visibleCount)` are nodes whose own box
   * overlaps the viewport — draw their fill, stroke, and label. Nothing
   * beyond `visibleCount` is meaningful.
   */
  visible: Uint32Array
  visibleCount: number
  /**
   * CHILD indices whose connector to `parent[i]` is to be drawn —
   * `edges[0, edgeCount)`. This is an INDEPENDENT set from `visible`, not a
   * superset or subset of it: a connector's own bounding box (the rectangle
   * spanned by its parent's exit point and its child's entry point) can
   * cross the viewport while neither endpoint's own box does — an elbow's
   * cross-axis leg is not bounded by either node's size, unlike the
   * growth-axis distance between a direct parent and child. Symmetrically, a
   * node's own box can graze the viewport somewhere its connector's anchor
   * points never reach. The engine indexes connector boxes separately from
   * node boxes for exactly this reason; see `engine.ts`'s `buildEdgeIndex`.
   * Nothing beyond `edgeCount` is meaningful.
   */
  edges: Uint32Array
  edgeCount: number
  /** Label per node index. May be empty when the tier draws no text. */
  labels: readonly string[]
  camera: Camera
  dpr: number
  tier: LodTier
  /** How to shape a connector between a parent and child — see `EdgeStyle`.
   * Fixed by the layout, resolved once per relayout by the engine. */
  edgeStyle: EdgeStyle
  /**
   * Which nodes sit in a stacked column, and the distances its rail is drawn
   * with — see `FrameStack`. `null` (or absent) when nothing is stacked, which
   * leaves every connector the `edgeStyle` above.
   */
  stack?: FrameStack | null
  /**
   * The group boxes to draw under everything else, with their titles — see
   * `render/groups.ts`. `null` or omitted when nothing is grouped.
   */
  groups?: FrameGroups | null
  /**
   * The cards are HTML over the canvas (core's `renderNode`), so a group title
   * stuck over them is the page's to draw — see `placeGroupTitles`. The canvas
   * still draws titles in their own strips, where no card is.
   */
  groupTitlesInDom?: boolean
  /**
   * Polar geometry for a sunburst — `[cx, cy, innerR, outerR, a0, a1]` per node
   * index, in world units — or `null` for every rectangular layout. When
   * present the renderer draws sectors INSTEAD of boxes; `boxes` still holds
   * each sector's bounding box, and is still what the cull in `visible` was
   * computed against.
   *
   * Interpolated during a focus transition, unlike `boxes`: a wheel drilling in
   * has to travel in polar space, because linearly interpolating the corners of
   * a sector's bounding box does not describe any arc along the way.
   */
  sectors: Float64Array | null
  /**
   * 1 per node that HAS children, none of which are on screen — `null` when
   * nothing is hiding anything, which is the whole steady state of a fully
   * expanded chart.
   *
   * It exists because the sunburst draws its own nodes and has no room for a
   * disclosure control: a segment is a slice of a ring. Without a mark, a
   * collapsed branch there
   * looks exactly like a leaf — the chart simply omits the fact that there is
   * more, which is worse than showing less.
   *
   * "Not on screen" covers both reasons a wheel has: the branch is closed, or
   * its children fell outside the ring window. They are one question to a
   * viewer, so they get one answer. The engine works it out per relayout; see
   * the block that fills it.
   */
  hasHidden: Uint8Array | null
  /**
   * Which branch each node belongs to, as the node index of its own top-level
   * ancestor (`-1` for a root itself) — and how deep it sits below that
   * ancestor. Together these are everything `render/palette.ts` needs to give a
   * node its colour. `null` on both for a layout that does not colour by
   * branch, which is the whole steady state of an ordinary org chart.
   *
   * Deliberately the STRUCTURE rather than the finished colours. Colour is a
   * paint concern: `setTheme` is documented as paint-only and must not be able
   * to trigger a relayout, which is exactly what an engine that had baked the
   * palette into a string per node would be forced into on every theme change.
   * These two arrays depend only on the tree, so the engine computes them once
   * per relayout and a theme swap re-derives colours from them for free.
   *
   * A highlighted or selected node still wins over the branch colour: an accent
   * means "the chart is answering you", and a branch colour is ambient.
   */
  branchOf: Int32Array | null
  branchDepth: Int32Array | null
  /** Each node's place among the children of its top-level branch, -1..1 —
   * see `Theme.paletteDrift`. Absent or `null` means no drift. */
  branchShift?: Float32Array | null
  /**
   * True for `lr`/`rl`. Connectors elbow along the tree's growth axis, which is
   * horizontal for those orientations and vertical otherwise — splitting on the
   * wrong axis makes the routing cross through node boxes.
   */
  horizontal: boolean
  /**
   * True for `bt`/`rl`: the tree grows up or to the left, so the "more inside"
   * mark hangs off the opposite side. Connectors need no telling — they read it
   * off the boxes.
   */
  reversed?: boolean
  /**
   * True when the chart reads right-to-left. Only the `folder` connector style
   * consults it — its spine drops under the row's leading edge, and which edge
   * that is flips with the reading direction. Every other style is already
   * mirrored by the time it gets here, because `applyOrientation` mirrored the
   * BOXES the anchors are derived from.
   */
  rtl: boolean
  /** 1 per highlighted node index, or null when nothing is highlighted. */
  highlight: Uint8Array | null
  /**
   * How strongly to paint `highlight`, 0..1 — a highlight arriving or leaving
   * is animated rather than switched (see the engine's `HIGHLIGHT_FADE_MS`).
   * `1` is the settled state and the only value a hand-assembled frame needs
   * to supply.
   */
  highlightAlpha: number
  /**
   * 1 per SELECTED node index, or null when nothing is selected. Keyed the
   * same way as `highlight`, and separate from it for the reason
   * `theme.selectionStroke` is separate from `highlightStroke`: the two say
   * different things and co-occur.
   */
  selected: Uint8Array | null
  /** Node currently being dragged, or -1. Drawn with reduced alpha. */
  dragIndex: number
  /**
   * The node a drop would land on right now, or `-1` when nothing is being
   * dragged over anything.
   *
   * Drawn as a preview of the result, not as a hover state: `into` outlines
   * the target, `before`/`after` draw an insertion line along the edge the
   * node would arrive at. A drag that only lit up whatever was under the
   * pointer would leave the viewer to guess which of the three a drop means,
   * and the whole point of the edge bands is that they mean different things.
   */
  dropIndex: number
  dropMode: DropMode
  /**
   * False when the drop under the pointer would be refused — the target is
   * inside the subtree being dragged. Drawn in the refusal colour rather than
   * simply not drawn: "nothing happens here" and "you are pointing at nothing"
   * look identical when the answer is an absence, and only one of them is
   * true.
   */
  dropValid: boolean
  /**
   * Per-SLOT opacity override for `visible[0, visibleCount)` — `revealAlpha[n]`
   * pairs with `visible[n]`, unlike `highlight` which is keyed by pruned
   * index. `null` in the common case (no expand/collapse transition is
   * affecting opacity this frame); when present, only nodes newly revealed by
   * an in-progress expand carry a value below `1`.
   */
  revealAlpha: Float32Array | null
  /**
   * Per-EDGE opacity for `edges[0, edgeCount)`, or `null` when every connector
   * is at full strength — which is every frame outside a reveal.
   *
   * A connector into a node that is arriving fades with it. Otherwise the line
   * is at full weight from the first frame while the node at its end is still
   * at nothing, and it reads as the connector arriving first, drawn through
   * space where there is not yet anything to connect.
   */
  edgeAlpha: Float32Array | null
  /**
   * Nodes removed by an in-progress collapse, still shrinking/fading toward
   * the ancestor that swallowed them. `[x, y, w, h]` per ghost at
   * `ghostBoxes[i * 4 .. i * 4 + 3]` (world units, same convention as
   * `boxes`); `ghostAlpha[i]` is its opacity. Only the first `ghostCount`
   * entries are meaningful. No connector or label is drawn for a ghost.
   */
  ghostBoxes: Float64Array
  ghostAlpha: Float32Array
  ghostCount: number
  /**
   * True while a one-shot expand/collapse confirmation ring is being drawn
   * this frame — a brief outline flash around the node a `setOpen` toggle
   * just acted on. When false, `ringBox`/`ringProgress` are meaningless.
   * Never true while animation is disabled, or for a `setOpen` call whose
   * caller explicitly opted it out of the ring (a deep toggle's descendants,
   * or an `expandAll`/`collapseAll` burst) — see engine.ts's
   * `setOpen`/`relayout` for how that's decided.
   */
  ringActive: boolean
  /**
   * `[x, y, w, h]` of the ringed node this frame, in world units — the same
   * convention as `boxes`, and following the same interpolated position as
   * the node itself during a layout transition (never a stale snapshot of
   * the final layout while the node glides elsewhere).
   */
  ringBox: Float64Array
  /**
   * The ringed node's index into this frame's per-node arrays, so the ring can
   * take the node's own branch colour. `-1` (or absent) when there is no ring,
   * or for a frame built without one.
   */
  ringIndex?: number
  /**
   * 0 (just fired) to 1 (fully faded) progress through the one-shot flash,
   * a pure function of the `now` passed to `render()` — never a renderer-
   * side clock read. The renderer derives both the outward growth and the
   * fade-out alpha from this single number.
   */
  ringProgress: number
  /**
   * Which connectors flow, by CHILD index in the pruned space — an edge is
   * named by the node it arrives at, since every node has exactly one parent.
   * `null` when none do, which is the common case and costs nothing.
   *
   * A mask rather than a per-edge callback because the edges are drawn as one
   * batched path per treatment: a stroke style belongs to a path, so each
   * distinct look is a pass, and a small fixed number of passes is affordable
   * where an arbitrary per-edge colour is not.
   */
  edgeFlow: Uint8Array | null
  /**
   * The clock, in seconds, for advancing the dash pattern.
   *
   * Handed over rather than read here, for the same reason `ringProgress` is
   * computed upstream: a frame has to be a pure function of its inputs. The
   * renderer turns it into an offset using its own `edgeFlowDash` and
   * `edgeFlowSpeed`, because both are theme tokens and the theme lives on
   * this side. An export ignores it, which is why the SVG's dashes stand
   * still.
   */
  edgeFlowSeconds: number
  /**
   * Extra links between nodes that are not tree edges — see `Options.links` —
   * as `[from0, to0, from1, to1, ...]` in node indices, already resolved to
   * what is on screen by `resolveLinks`. `null` or empty for none. Drawn over
   * the node shapes and under the labels, each routed by `linkPath`.
   */
  links?: Int32Array | null
  /**
   * Per drawn link (one entry per pair in `links`): arrowhead flags, see
   * `LINK_ARROW_END` / `LINK_ARROW_START`. `null` for no arrows anywhere.
   */
  linkArrows?: Uint8Array | null
  /** Per drawn link: the text on its middle, or `null` for none. */
  linkLabels?: readonly (string | null)[] | null
  /**
   * Per drawn link: which ends stand in for a node that is not on screen —
   * moved up to a collapsed ancestor by `resolveLinks`. Same bits as
   * `linkArrows`. Such an end gets an open ring instead of an arrowhead, so
   * the link does not claim the ancestor as its end. `null` when no end is.
   */
  linkFolded?: Uint8Array | null
  /** Per drawn link: its own colour, or `null` for `theme.linkStroke`. */
  linkColors?: readonly (string | null)[] | null
  /** The drawn node whose links stand out, the rest faded; `-1` or omitted
   * for none. Ignored when none of the links touches it. */
  linkFocus?: number
  /** The drawn node the keyboard is on, ringed for as long as it is; `-1` or
   * omitted for none. */
  keyboardFocus?: number
}

export interface DrawCallStats {
  /** Stroke calls spent on edges. Batching keeps this at 1 for any node count. */
  edgeStrokes: number
  /** Nodes drawn. */
  nodes: number
  /** Labels drawn. */
  labels: number
}

export interface Renderer {
  /** `width`/`height` are CSS pixels; the backing store is scaled by `dpr`. */
  resize(width: number, height: number, dpr: number): void
  draw(frame: Frame): void
  /**
   * Swaps the theme this renderer paints with, effective from the next
   * `draw()` call. Paint-only: the renderer never derives layout or hit-test
   * geometry from theme tokens (that stays entirely in the engine's `Frame`),
   * so this cannot trigger a relayout or re-cull — it just changes which
   * colours/radii the very next frame's fills/strokes use.
   */
  setTheme(theme: Theme): void
  readonly stats: { lastDrawCalls: DrawCallStats }
}
