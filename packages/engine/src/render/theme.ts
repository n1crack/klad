import { DARK_PALETTE, DEFAULT_PALETTE } from './palette.js'

/** Drawing tokens for the canvas layers. Colours are any CSS colour string. */
export interface Theme {
  nodeFill: string
  /**
   * Fill for the `block` LOD tier (the smallest/most-zoomed-out tier — shapes
   * only, no text; see `render/lod.ts`) — deliberately SEPARATE from
   * `nodeFill` rather than reusing it, so the far-zoom "just the tree's
   * connector skeleton" view can be styled (or left invisible) independently
   * of the readable-zoom node colour. Defaults to `'transparent'`: at that
   * tier, by default, only the connectors (`edgeStroke`) are visible, not
   * solid boxes — zoomed all the way out, a chart with thousands of solid
   * `nodeFill` boxes reads as a wall of colour, not a tree shape; leaving
   * `block` tier see-through shows the STRUCTURE instead, with the option to
   * opt back into a colour by setting this. The renderer (`canvas2d.ts`)
   * treats the exact string `'transparent'` as a signal to skip the fill
   * call entirely, not merely as a colour that happens to paint nothing — a
   * real (if wasted) `ctx.fill()` per on-screen node is exactly the kind of
   * per-node cost the 50k budget can't absorb at the tier BUSIEST with nodes
   * on screen at once.
   */
  blockFill: string
  nodeStroke: string
  nodeStrokeWidth: number
  cornerRadius: number
  edgeStroke: string
  edgeWidth: number
  /**
   * World units, like `cornerRadius` — scales with zoom the same way (the
   * renderer multiplies it by `camera.k` right alongside the node corner
   * radius). Defaults to `0`: a sharp 90-degree elbow, unchanged from every
   * existing consumer's current output. Set above `0` for a rounded elbow —
   * an arc/quadratic at each bend instead of a hard `lineTo` corner, in both
   * `canvas2d.ts` and `svg.ts` (the export deliberately mirrors the canvas
   * exactly). Clamped per-edge against that edge's own two segment lengths
   * (see each renderer's elbow-drawing code) so a short connector's arcs
   * never overshoot and cross — the clamp is applied at draw time, not
   * here, since it depends on the specific edge's geometry.
   */
  edgeCornerRadius: number
  /** The label ink. `'transparent'` draws no labels at all (the pass is
   * skipped, not painted invisibly) — for a host whose own cards carry the
   * text and who wants the shapes alone once zoomed out past them. */
  labelColour: string
  /** A full CSS font shorthand, e.g. '14px system-ui, sans-serif'. */
  labelFont: string
  /** Inset from the node box to the label, in world units. */
  labelPadding: number
  highlightFill: string
  highlightStroke: string
  /**
   * Colour and width for a connector whose BOTH endpoints are highlighted —
   * the edges along a highlighted path, which is what makes "show me the way
   * to this node" read as a route rather than a set of separately lit nodes.
   * Kept as their own tokens rather than reusing `highlightStroke`/`edgeWidth`
   * because a line needs more weight than a node outline to register at the
   * same strength: an edge is one pixel of ink where a node is a whole box of
   * it.
   */
  edgeHighlightStroke: string
  edgeHighlightWidth: number
  /**
   * Blur radius, in SCREEN pixels, for a halo drawn under the highlighted
   * path. `0` — the default — draws none, which is every existing consumer's
   * current output.
   *
   * Screen rather than world, like the "more inside" mark: a glow is a
   * property of the ink, not of the diagram, and one that shrank with the
   * camera would be gone at exactly the zoom where a route across a big chart
   * is worth pointing at. Costs one extra stroke of the already-built
   * highlight path, and only while something is actually lit.
   */
  edgeHighlightGlow: number
  /**
   * Draw each connector in the colour of the node it leads TO, rather than
   * all of them in `edgeStroke`.
   *
   * Off by default. It needs branch colours to exist at all (`colourBranches`,
   * or a layout that turns them on for itself), and it deliberately takes the
   * CHILD's fill rather than a branch base colour, so a connector matches the
   * card at its end and a branch reads as one family shading away from the
   * root. Drawn as one stroked path per distinct colour, so the cost is the
   * palette's size and not the edge count.
   */
  edgeBranchColours: boolean
  /**
   * Whether a NODE takes its branch's colour, when branch colours exist at all.
   *
   * On by default, which is what `colourBranches` has always meant. Turned off
   * by a chart whose nodes are its own DOM cards: the canvas paints those
   * nodes only in the moments the overlay is not there — below its zoom
   * threshold, and for the frame or two a zoom step takes — and a solid
   * branch-coloured slab appearing in place of a card is a visible change of
   * character. The connectors keep their colours either way; this is only
   * about the boxes.
   */
  nodeBranchColours: boolean
  /**
   * Whether a highlighted connector is RECOLOURED, or merely lit.
   *
   * `true` — the default, and what every existing consumer gets — paints the
   * path in `edgeHighlightStroke`, which is what makes a route read as a
   * route on a chart whose connectors are all one colour anyway.
   *
   * `false` keeps each connector's own colour and gives it the extra width
   * and the halo only. On a chart that already colours its connectors by
   * branch, recolouring the path throws away the one thing it was saying —
   * which branch this is — at the exact moment the viewer is asking about it.
   */
  edgeHighlightRecolours: boolean
  /**
   * Whether a highlighted NODE is repainted in `highlightFill`, or lifted.
   *
   * `true` — the default — fills it with `highlightFill`, which is what makes
   * a search hit findable on a chart whose nodes are all one colour.
   *
   * `false` keeps the node's own fill and shifts its lightness by
   * `highlightLift` instead — and keeps its outline: a sunburst sector keeps
   * its `surface` hairline rather than taking `highlightStroke`. The same argument as `edgeHighlightRecolours`,
   * and it matters most on a sunburst: a sector's colour IS which branch it
   * belongs to, so flooding it with one flat accent answers "which one is the
   * pointer on" by deleting the answer to "what is it".
   */
  nodeHighlightRecolours: boolean
  /**
   * How far `nodeHighlightRecolours: false` shifts a lit node's own fill, in
   * OKLab lightness — positive lighter, negative darker. Perceptual, so the
   * same number reads as the same step on a pale leaf and a saturated root.
   */
  highlightLift: number
  /**
   * Whether to draw the "there is more inside this" mark — the short stub and
   * dot hanging off a collapsed node (rectangular layouts), the inner arc or
   * halo (the wheels).
   *
   * On by default: at a zoom where the cards and their toggles are gone it is
   * the only thing saying a branch continues. A design that says so its own
   * way — a badge on the card, a count, a chevron — turns it off rather than
   * having both.
   */
  hiddenMark: boolean
  /**
   * A dot grid painted UNDER everything, in world units, or `'transparent'`
   * (the default) for none.
   *
   * On the canvas rather than behind it, on purpose. A page can put a grid on
   * the element with two lines of CSS, and it will be a frame behind the chart
   * on every pan: the background is composited from a style the page updates
   * after the fact, while the diagram is drawn from the camera the frame was
   * rendered with. Painting it here means one draw, one camera, nothing to
   * fall behind — and it scales and offsets with the zoom for free.
   */
  gridDot: string
  /**
   * The box behind each team when `teamBoxes` is on — see `Options.teamBoxes`.
   * Translucent by default, so it tints whatever the page puts behind the
   * chart rather than covering it.
   */
  teamFill: string
  /**
   * A group box — see `Options.group`: its fill, its outline, its title's
   * colour and font. Translucent like `teamFill`, so nested boxes deepen.
   * `'transparent'` fill and stroke draw no box; the title stays.
   */
  groupFill: string
  groupStroke: string
  groupTitle: string
  groupTitleFont: string
  /** Spacing between grid dots, in world units. */
  gridSpacing: number
  /** Radius of each grid dot, in world units. */
  gridDotSize: number
  /**
   * A flowing connector — see `Options.edgeFlow`. Its own colour and weight
   * because "this one is different" is the whole message, and a dash pattern
   * in the same ink as everything else reads as a rendering artefact.
   *
   * `edgeFlowDash` is the dash pattern in screen pixels, unscaled by zoom: a
   * dash that shrank as you zoomed out would stop being legible exactly when
   * the chart got busy enough to need it. `edgeFlowSpeed` is pixels per
   * second, negative to run the other way.
   */
  edgeFlowStroke: string
  edgeFlowWidth: number
  edgeFlowDash: number[]
  edgeFlowSpeed: number
  /**
   * An extra link between two nodes that is not a tree edge — see
   * `Options.links`. Dashed by default because it is a different KIND of
   * line from a connector: a dotted-line report, a matrix relationship,
   * something the tree's own shape does not say. `linkWidth` and `linkDash`
   * are in screen pixels, unscaled by zoom, like `edgeFlowDash`; an empty
   * `linkDash` draws them solid.
   */
  linkStroke: string
  linkWidth: number
  linkDash: number[]
  /**
   * The font of a link's `label`, drawn on a pill at the link's middle: the
   * pill is `surface` with a `linkStroke` outline, the text `labelColour`.
   * Smaller than `labelFont` because it annotates a line, not a node.
   */
  linkLabelFont: string
  /**
   * A small arrow where a connector or link runs off the screen with the node
   * at its end out of sight, pointing at where that node is.
   */
  offscreenArrows: boolean
  /** Alpha applied to a node while it is being dragged. */
  dragGhostAlpha: number
  /**
   * Outline for a SELECTED node, and its weight.
   *
   * Deliberately separate from `highlightStroke`, which the two could easily
   * have shared: a highlight is something the chart is telling you (a search
   * hit, the route to a node), and a selection is something you told the
   * chart. They co-occur constantly — select a node, then search — and a
   * viewer who cannot tell which of the two a lit node is has lost the
   * distinction that makes either useful. Drawn OVER the node's own stroke
   * rather than replacing it, so a selected node still reads as the kind of
   * node it is.
   */
  selectionStroke: string
  selectionStrokeWidth: number
  /**
   * Categorical hues for the layouts that fill their nodes by branch — the
   * sunburst's sectors, and any other chart's cards when asked. Slot order is
   * meaningful and the list is never cycled; see `render/palette.ts` for the
   * rules and for what happens past the last slot.
   */
  palette: readonly string[]
  /** The one colour every branch past the last palette slot shares. Neutral on
   * purpose: "not one of the named branches" is exactly what it means, and a
   * ninth hue would say something the palette can't back up. */
  paletteOther: string
  /**
   * How far, in degrees round the hue circle, a top-level branch's children
   * may move from the branch's own palette colour — each takes a hue spread
   * evenly across that range by its place among its siblings, and passes it
   * down to its own descendants. `0` (the default) keeps one hue per branch.
   *
   * For a tree where one branch holds most of the nodes, which otherwise
   * fills most of a sunburst with one colour. Kept modest — 20 to 30 — the
   * children stay recognisably the branch's colour; past about 40 a branch's
   * edge starts to resemble its neighbour's. See `computeNodeFills`.
   */
  paletteDrift: number
  /**
   * Fill for a root — a sunburst's centre hub, the top of a file list. Neutral
   * rather than a palette slot: the root is what the branches hang off, not one
   * of them, and giving it slot 1 makes the first branch look like the root's
   * continuation.
   */
  hubFill: string
  /**
   * The colour BEHIND the chart — the page or panel the canvas sits on.
   *
   * The renderer never fills the whole canvas with it (the canvas stays
   * transparent, so a host's own background shows through). It is here because
   * a sunburst's sectors tile the disc with no space between them, and the
   * separation between neighbours is drawn as a hairline in this colour: a gap
   * that reads as the surface showing through, rather than as a border drawn
   * around each sector. Get it wrong and the "gaps" are visible lines in the
   * wrong colour.
   */
  surface: string
  /**
   * Width of that separation, in screen pixels — constant at any zoom, like
   * `ringStrokeWidth`, since it is a visual gap rather than part of the
   * geometry. Set to 0 for a continuous disc with no separation at all.
   */
  sectorGap: number
  /**
   * Corner radius of a sunburst sector, in screen pixels. Each corner is cut
   * as an arc tangent to the sector's side and its edge, and shrinks to what
   * a thin or narrow sector has room for. Paired with a wider `sectorGap` it
   * reads as separate tiles rather than one disc cut into slices. 0, the
   * default, keeps square corners.
   */
  sectorRadius: number
  /**
   * The label colour used where `labelColour` would be unreadable — on a dark
   * sector fill, under a light-mode theme. Sector labels pick whichever of the
   * two has more contrast against the fill actually behind them, per sector;
   * see `inkOn` in `render/palette.ts`. Nothing outside the filled layouts
   * consults it.
   */
  labelColourInverse: string
  /**
   * The drop preview during a drag: the outline around a node a drop would go
   * INTO, and the insertion line for a drop beside one.
   *
   * Its own token rather than a reuse of `selectionStroke`, which it would sit
   * next to constantly — a drag usually starts from a selection. Same reason
   * selection is separate from highlight: they co-occur, and a viewer who
   * cannot tell "what I picked" from "where this is going" has lost the
   * distinction that makes the preview worth drawing.
   */
  dropStroke: string
  /** The same preview where the drop would be REFUSED — the target is inside
   * the subtree being dragged. Drawn rather than omitted: an absence cannot
   * distinguish "not allowed" from "not pointing at anything". */
  dropRefusedStroke: string
  dropStrokeWidth: number
  /** Colour of the one-shot expand/collapse confirmation ring. */
  ringStroke: string
  /**
   * Screen pixels, constant regardless of zoom — NOT divided by `camera.k`
   * before drawing. Node/edge coordinates in this renderer are already
   * converted to screen space by the time they reach the canvas context
   * (`world * k + camera.xy`, computed in JS — see canvas2d.ts), and
   * `ctx.lineWidth` operates directly in that already-converted space, the
   * same way `nodeStrokeWidth`/`edgeWidth` already do above. Dividing by
   * `k` would be correct only in a pipeline that draws in world units under
   * a `ctx.scale(k, k)` transform, which this one deliberately does not
   * use; doing so here would invert the intended effect (a fat ring when
   * zoomed out, a near-invisible one zoomed in).
   */
  ringStrokeWidth: number
  /**
   * Maximum outward growth of the ring over its lifetime, in screen pixels
   * — a few pixels reads as "expands slightly", not a bloom. Same
   * screen-space reasoning as `ringStrokeWidth`: canvas2d.ts adds this
   * directly to the node's already-screen-space box, so it needs no
   * division by `k` either.
   */
  ringMaxOffset: number
}

// Frozen so no consumer can poison it module-globally (e.g.
// `DEFAULT_THEME.nodeFill = 'hotpink'`, which would silently change every
// later `resolveTheme()` call's result). `resolveTheme` only ever spreads
// from this object into a fresh one, so freezing it changes nothing else.
export const DEFAULT_THEME: Readonly<Theme> = Object.freeze({
  nodeFill: '#ffffff',
  blockFill: 'transparent',
  nodeStroke: '#d4d4d8',
  nodeStrokeWidth: 1,
  cornerRadius: 6,
  edgeStroke: '#d4d4d8',
  edgeWidth: 1,
  edgeCornerRadius: 0,
  labelColour: '#18181b',
  labelFont: '14px system-ui, -apple-system, Segoe UI, sans-serif',
  labelPadding: 10,
  highlightFill: '#fef3c7',
  selectionStroke: '#2563eb',
  selectionStrokeWidth: 2.5,
  highlightStroke: '#f59e0b',
  edgeHighlightStroke: '#f59e0b',
  edgeHighlightWidth: 2.5,
  edgeHighlightGlow: 0,
  edgeBranchColours: false,
  nodeBranchColours: true,
  edgeHighlightRecolours: true,
  nodeHighlightRecolours: true,
  highlightLift: 0.1,
  hiddenMark: true,
  gridDot: 'transparent',
  teamFill: 'rgba(113, 113, 122, 0.1)',
  groupFill: 'rgba(113, 113, 122, 0.1)',
  groupStroke: 'rgba(113, 113, 122, 0.3)',
  groupTitle: '#3f3f46',
  groupTitleFont: '600 12px system-ui, -apple-system, Segoe UI, sans-serif',
  gridSpacing: 24,
  gridDotSize: 1,
  edgeFlowStroke: '#2563eb',
  edgeFlowWidth: 2,
  edgeFlowDash: [6, 6],
  // A soft violet: coloured enough to read as its own kind of line against
  // the grey connectors, light enough not to compete with the cards. Free of
  // every other accent's meaning (blue selects, amber highlights, green and
  // red judge a drop).
  linkStroke: '#a78bfa',
  linkWidth: 1.5,
  linkDash: [5, 4],
  linkLabelFont: '12px system-ui, -apple-system, Segoe UI, sans-serif',
  offscreenArrows: true,
  edgeFlowSpeed: 24,
  dragGhostAlpha: 0.6,
  palette: DEFAULT_PALETTE,
  paletteOther: '#9c9c96',
  paletteDrift: 0,
  hubFill: '#f0efec',
  surface: '#ffffff',
  sectorGap: 1.5,
  sectorRadius: 0,
  labelColourInverse: '#ffffff',
  dropStroke: '#16a34a',
  dropRefusedStroke: '#dc2626',
  dropStrokeWidth: 2.5,
  // Reuses the highlight accent rather than introducing a new hue — the
  // ring and the highlight both mean "this node", so sharing a colour
  // keeps the palette's visual vocabulary small.
  ringStroke: '#f59e0b',
  ringStrokeWidth: 1.5,
  ringMaxOffset: 4,
})

/**
 * The same theme for a dark host. Not a mode the library switches into on its
 * own — it has no opinion about your page — but the set of values you would
 * otherwise have to derive by hand, ready to spread:
 *
 * ```ts
 * chart.api.setTheme(dark ? DARK_THEME : DEFAULT_THEME)
 * ```
 *
 * Two of these tokens are not free to choose, and they are the reason this
 * exists rather than being left as an exercise. `nodeFill` and `cornerRadius`
 * are painted BEHIND your overlay cards: whatever colour and radius the card's
 * own CSS uses, these have to be the same, or the box underneath shows around
 * the card's edges — a halo at each corner where the two rounded rectangles
 * part company, or in the light-theme-under-dark-cards case a white slab
 * behind every card. Drive both from one place (a CSS custom property the card
 * and this both read) rather than setting them twice and hoping.
 *
 * The accents (`highlightStroke`, `edgeHighlightStroke`, `ringStroke`) are the
 * same amber as the light theme: they answer a question the user just asked,
 * and that meaning should not change with the page's background. Only
 * `highlightFill`, which is a large filled area rather than a line, moves to
 * the dark end of the same hue — amber-100 behind white text is unreadable.
 */
export const DARK_THEME: Readonly<Theme> = Object.freeze({
  ...DEFAULT_THEME,
  nodeFill: '#1b2029',
  nodeStroke: '#333c4b',
  selectionStroke: '#60a5fa',
  edgeStroke: '#3a4453',
  labelColour: '#e7eaf0',
  highlightFill: '#4a3a12',
  // The same eight hues, stepped for a dark surface — see `DARK_PALETTE`.
  palette: DARK_PALETTE,
  paletteOther: '#6b6b66',
  paletteDrift: 0,
  hubFill: '#2a3140',
  // Must match the host's own panel colour, not merely "some dark" — this is
  // what a sunburst's sector gaps are drawn in, and a gap in the wrong dark
  // reads as a drawn border rather than as space. Drive it from the same CSS
  // custom property the page's background uses, exactly like `nodeFill`.
  surface: '#111318',
  labelColourInverse: '#0b0b0b',
  // Lifted for a dark surface. Both keep their meaning — go / no — which is
  // why they move step rather than hue.
  dropStroke: '#4ade80',
  dropRefusedStroke: '#f87171',
  // Lifted like the rest: the default blue disappears into a dark connector.
  edgeFlowStroke: '#60a5fa',
  linkStroke: '#a78bfa',
  teamFill: 'rgba(148, 163, 184, 0.1)',
  groupFill: 'rgba(148, 163, 184, 0.1)',
  groupStroke: 'rgba(148, 163, 184, 0.28)',
  groupTitle: '#cbd5e1',
})

/** Assigns `value` into `target[key]` only when it is not `undefined`. */
function assignDefined<T, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) target[key] = value
}

/**
 * Merges `partial` over `base` (defaults to `DEFAULT_THEME`). Keys explicitly
 * set to `undefined` are skipped rather than overwriting `base`'s own value
 * with `undefined` — `exactOptionalPropertyTypes` blocks that at the TS
 * boundary, but a JS consumer or an `as` cast can still produce
 * `{ nodeStroke: undefined }`, and that should leave `base`'s value in place
 * rather than erasing it.
 *
 * The `base` parameter is what lets a runtime theme update (see
 * `KladApi.setTheme` in packages/core) merge a partial over the
 * chart's CURRENT (already-resolved) theme rather than always back over the
 * built-in defaults — a second `resolveTheme({ nodeFill }, currentTheme)`
 * call keeps every token an earlier `setTheme` call already set, changing
 * only the one this call names. Defaulting to `DEFAULT_THEME` keeps every
 * existing single-argument call site (construction-time resolution) exactly
 * as it was.
 */
export function resolveTheme(partial?: Partial<Theme>, base: Theme = DEFAULT_THEME): Theme {
  const theme: Theme = { ...base }
  if (partial !== undefined) {
    for (const key of Object.keys(partial) as (keyof Theme)[]) {
      assignDefined(theme, key, partial[key])
    }
  }
  return theme
}
