import type { EdgeStyle } from './renderer.js'
import type { FrameGroups } from './groups.js'
import { STACK_CHILD, STACK_NONE } from '../layout/stack.js'

/**
 * The single source of truth for where a connector attaches.
 *
 * Three places need to agree about this, exactly, and they are in three
 * different files: `canvas2d.ts` draws the path, `svg.ts` writes the same path
 * into an export that is supposed to be indistinguishable from the canvas, and
 * `engine.ts`'s `buildEdgeIndex` builds the bounding box the culler uses to
 * decide whether that path is on screen at all. Any drift between them is a
 * bug you only see at the edges of the viewport, or only in the export — which
 * is to say, a bug you find late. So the anchor maths lives here once and all
 * three call it.
 *
 * Everything in this module works in WORLD units and knows nothing about the
 * camera; each caller applies its own transform afterwards.
 */

/** A connector's two endpoints, parent side then child side. */
export interface EdgeAnchors {
  px: number
  py: number
  cx: number
  cy: number
}

/**
 * Where the folder spine sits, as a fraction of the way from the parent's
 * leading edge to the child's — so `0.5` puts it down the middle of the indent
 * gutter, which is where a file explorer draws it.
 *
 * Deliberately derived from the two boxes rather than from the parent's own
 * width. A file list's rows are usually all the SAME width (they are rows of a
 * list, not cards), so any fraction of the parent's width lands somewhere
 * arbitrary — at a typical row width it overshoots the gutter entirely and
 * puts the spine on top of the child's leading edge, which draws a stub a few
 * pixels long instead of a guide line. The gap between the two leading edges
 * IS the indent, and the indent is exactly the space the line is meant to
 * occupy.
 */
export const FOLDER_SPINE_FRAC = 0.5

/**
 * A connector's shape: one of the public styles, or `rail` — how a card in a
 * stacked column is joined to its parent (see `layout/stack.ts`). Not a style
 * anyone chooses: it is what the layout made of that one edge, so it stays out
 * of `EdgeStyle`.
 *
 * A rail leaves the parent's bottom-centre like a tiered elbow, turns across
 * at `bus` below it, then runs down the gutter to the left of the column and
 * steps into the card's leading edge at its middle. Every card in a column
 * shares the same vertical, so a column reads as one line with a tick per
 * person — the guide line on a printed org chart.
 */
export type EdgeShape = EdgeStyle | 'rail'

/**
 * What a frame knows about stacked columns: `kinds` per node, as
 * `LayoutResult.stacked` (0 none, 1 in a column, 2 nested in one), plus the
 * distances it is drawn with, in world units — see `stackGeometry`. `bus` and
 * `gutter` place a rail; `gap` and `indent` place a column card's "more
 * inside" mark (see `stackedStub`).
 */
export interface FrameStack {
  kinds: Uint8Array
  bus: number
  gutter: number
  gap: number
  indent: number
}

/**
 * The shape of the connector INTO `child`. A chart that draws no connectors
 * keeps drawing none: stacking changes where cards go, not whether lines do.
 */
export function edgeShapeFor(
  style: EdgeStyle,
  stack: FrameStack | null | undefined,
  child: number,
): EdgeShape {
  if (stack == null || style === 'none') return style
  const kind = stack.kinds[child] ?? STACK_NONE
  if (kind === STACK_NONE) return style
  return kind === STACK_CHILD ? 'rail' : 'folder'
}

/**
 * The shape of the connectors OUT of `node` — what its exit point and its
 * reveal follow. A card inside a column lists its children under itself, so
 * it leaves the way a file row does.
 */
export function exitShapeFor(
  style: EdgeStyle,
  stack: FrameStack | null | undefined,
  node: number,
): EdgeStyle {
  if (stack == null || style === 'none') return style
  return (stack.kinds[node] ?? STACK_NONE) === STACK_NONE ? style : 'folder'
}

/**
 * A rail's corners, in world units: parent, bus, the top of the gutter, the
 * card's row, the card. `a` from `edgeAnchors('rail', ...)`.
 */
export function railPoints(a: EdgeAnchors, stack: FrameStack, rtl: boolean): number[] {
  const busY = a.py + stack.bus
  const railX = a.cx + (rtl ? stack.gutter : -stack.gutter) / 2
  return [a.px, a.py, a.px, busY, railX, busY, railX, a.cy, a.cx, a.cy]
}

/**
 * Anchors for one connector, by style. `(px, py)` is where it leaves the
 * parent and `(cx, cy)` where it enters the child; what happens BETWEEN them
 * is the drawing code's business (an elbow, a spine, a straight line), but
 * both ends are fixed here.
 *
 * `rtl` mirrors the folder spine to the row's right-hand edge, since a
 * right-to-left file list indents the other way.
 *
 * `toBox`: the child box is a group's box (see `childEndBox`), which is
 * translucent and has a title along its top. A line into it stops at its edge
 * — the one facing the parent — and never runs on inside it.
 */
export function edgeAnchors(
  style: EdgeShape,
  horizontal: boolean,
  rtl: boolean,
  px0: number,
  py0: number,
  pw: number,
  ph: number,
  cx0: number,
  cy0: number,
  cw: number,
  ch: number,
  toBox = false,
): EdgeAnchors {
  switch (style) {
    case 'folder': {
      // Down the indent gutter under the parent, then a short tick into the
      // child's leading edge at its vertical centre.
      //
      // The spine's x depends only on the PARENT and its indent, never on
      // which child this edge leads to — every child of the same parent is
      // indented by the same step, so every one of these lines lands on the
      // same vertical. That is what makes a run of siblings read as one guide
      // line down the gutter rather than as a separate bracket per row.
      const parentLead = rtl ? px0 + pw : px0
      const childLead = rtl ? cx0 + cw : cx0
      const spine = parentLead + (childLead - parentLead) * FOLDER_SPINE_FRAC
      // A spine over a group's box would come down through its title: it
      // stops on the box's top edge instead.
      if (toBox && spine > cx0 && spine < cx0 + cw) return { px: spine, py: py0 + ph, cx: spine, cy: cy0 }
      return { px: spine, py: py0 + ph, cx: childLead, cy: cy0 + ch / 2 }
    }
    case 'rail':
      // Out of the parent like a tiered elbow; into the card's leading edge at
      // its middle, like a file row. What runs between is `railPoints`.
      return {
        px: px0 + pw / 2,
        py: py0 + ph,
        cx: rtl ? cx0 + cw : cx0,
        cy: cy0 + ch / 2,
      }
    case 'spoke': {
      // Centre to centre: the shortest straight line between the two nodes —
      // into a group's box, only as far as its edge.
      const px = px0 + pw / 2
      const py = py0 + ph / 2
      const cx = cx0 + cw / 2
      const cy = cy0 + ch / 2
      if (!toBox) return { px, py, cx, cy }
      const dx = cx - px
      const dy = cy - py
      const back = Math.min(1, dx === 0 ? 1 : cw / 2 / Math.abs(dx), dy === 0 ? 1 : ch / 2 / Math.abs(dy))
      return { px, py, cx: cx - dx * back, cy: cy - dy * back }
    }
    case 'none':
      // Degenerate but well-defined: a zero-length connector at the parent's
      // centre. Nothing draws it (see `edgeStyleDrawsConnectors`), and a
      // caller that asks anyway gets an empty box rather than NaN.
      return { px: px0 + pw / 2, py: py0 + ph / 2, cx: px0 + pw / 2, cy: py0 + ph / 2 }
    case 'tiered':
    // A curve between the same two points an elbow would join, so the ends
    // agree and only the middle differs.
    case 'bezier':
    default:
      // The two edges that face each other, so a child behind its parent
      // (`bt`, `rl`) is joined the other way round. By the far edges instead,
      // the middle of the line — where a curve bends and an elbow turns — would
      // depend on the cards' sizes and not only on the gap between them. By
      // centres, so cards that touch (`spacing: 0`) count too.
      if (horizontal ? cx0 + cw / 2 < px0 + pw / 2 : cy0 + ch / 2 < py0 + ph / 2) {
        return horizontal
          ? { px: px0, py: py0 + ph / 2, cx: cx0 + cw, cy: cy0 + ch / 2 }
          : { px: px0 + pw / 2, py: py0, cx: cx0 + cw / 2, cy: cy0 + ch }
      }
      return horizontal
        ? { px: px0 + pw, py: py0 + ph / 2, cx: cx0, cy: cy0 + ch / 2 }
        : { px: px0 + pw / 2, py: py0 + ph, cx: cx0 + cw / 2, cy: cy0 }
  }
}

/**
 * The two control points for a `bezier` connector, given its anchors.
 *
 * Pulled along the GROWTH axis and halfway across the gap, which is what makes
 * the curve leave the parent and enter the child square-on — a curve that left
 * at an angle would read as pointing at a sibling. Both control points stay
 * inside the rectangle the anchors span, so `edgeBBox` bounds this exactly as
 * it bounds an elbow and the culler needs no special case.
 */
export function bezierControls(
  a: EdgeAnchors,
  horizontal: boolean,
): { c1x: number; c1y: number; c2x: number; c2y: number } {
  if (horizontal) {
    const mid = (a.px + a.cx) / 2
    return { c1x: mid, c1y: a.py, c2x: mid, c2y: a.cy }
  }
  const mid = (a.py + a.cy) / 2
  return { c1x: a.px, c1y: mid, c2x: a.cx, c2y: mid }
}

/**
 * The rectangular "more inside" mark, in SCREEN pixels: how far the stub
 * reaches out of the node, and the radius of the dot it ends in. Screen rather
 * than world so the mark is the same size at every zoom — it exists to be
 * noticed from far out, which is exactly where a world-scaled one would be
 * sub-pixel. Shared with `canvas2d.ts` and `svg.ts`, whose drawing has to
 * match, and with the engine, whose reveal starts where this mark ends.
 */
export const HIDDEN_STUB_PX = 9
export const HIDDEN_DOT_PX = 2.5

/**
 * Where a "there is more inside this" mark hangs off a node, for the
 * rectangular layouts — the direction its first connector WOULD leave in, as a
 * unit vector, plus the point it would leave from.
 *
 * Deliberately the connector's own exit rather than some free-floating badge
 * in a corner. The mark means "a branch continues here", and the place a
 * branch continues from is not a matter of opinion: it is wherever the edges
 * to this node's children attach, which is what `edgeAnchors` above already
 * decides. A badge somewhere else would be a second, competing answer to a
 * question the layout has settled.
 *
 * Only ever asked about a RECTANGULAR chart: both callers reach this after
 * ruling out sectors, because a wheel marks its own nodes in its own
 * geometry (an arc inside the segment) and a stub
 * poking out of a sector would point at the ring that is already there.
 *
 * That is why `spoke` and `none` answer the same as `tiered` here rather than
 * `null`. `none` comes from `sunburst`, which never reaches this question. Now that `edgeStyle` can be chosen on its own, a tidy chart can ask
 * for either, and it still has a branch continuing downward whether or not a
 * line is drawn to it. Returning `null` there would delete the only thing
 * saying so at a zoom where the cards and their toggles are gone.
 *
 * `reversed` is `Frame.reversed`: the branch opens up (`bt`) or to the left
 * (`rl`), so the mark hangs off that side.
 *
 * World units and a unit direction; the caller scales the length, so the mark
 * keeps the same size on screen at any zoom.
 */
export function hiddenStub(
  style: EdgeStyle,
  horizontal: boolean,
  rtl: boolean,
  x: number,
  y: number,
  w: number,
  h: number,
  reversed = false,
): { x: number; y: number; dx: number; dy: number } | null {
  switch (style) {
    case 'folder':
      // A judgement rather than a geometry problem, and the one style that
      // really does want nothing. A file list is a column of rows with a
      // disclosure control on each one; a stub hanging off the bottom of a row
      // says the same thing the chevron beside its name already does, in a
      // second place, and reads as a stray guide line rather than as a mark.
      return null
    case 'tiered':
    case 'spoke':
    case 'none':
    default:
      if (reversed) {
        return horizontal ? { x, y: y + h / 2, dx: -1, dy: 0 } : { x: x + w / 2, y, dx: 0, dy: -1 }
      }
      return horizontal ? { x: x + w, y: y + h / 2, dx: 1, dy: 0 } : { x: x + w / 2, y: y + h, dx: 0, dy: 1 }
  }
}

/**
 * The "more inside" mark for a card in a stacked column: straight down from
 * where its own children's guide line will leave it — the folder spine, half
 * an indent in from its leading edge — since that is where they are listed
 * when it opens. It used to stick out of the card's side, which pointed one
 * way while the children arrived from another.
 *
 * Under the card is the next card in the column, `stack.gap` away, so the
 * mark carries that as its `room` and is cut to fit — see `markLength`.
 */
export function stackedStub(
  rtl: boolean,
  x: number,
  y: number,
  w: number,
  h: number,
  stack: FrameStack,
): { x: number; y: number; dx: number; dy: number; room: number } {
  const inset = stack.indent * FOLDER_SPINE_FRAC
  return { x: rtl ? x + w - inset : x + inset, y: y + h, dx: 0, dy: 1, room: stack.gap }
}

/**
 * How long a mark's line is on screen, in pixels: `HIDDEN_STUB_PX`, or less
 * when `room` (world units, at zoom `k`) is all there is before the next card,
 * so the dot stops a pixel short of it. Never negative — at a zoom where even
 * the dot does not fit, the dot alone is what says a branch continues.
 */
export function markLength(room: number | undefined, k: number): number {
  if (room === undefined) return HIDDEN_STUB_PX
  return Math.max(0, Math.min(HIDDEN_STUB_PX, room * k - HIDDEN_DOT_PX - 1))
}

/**
 * False for a style that draws nothing, so the engine can skip building an
 * edge index at all rather than building one and having the renderer ignore
 * it. On a sunburst that saves an O(n) pass and an entire quadtree per
 * relayout.
 */
export function edgeStyleDrawsConnectors(style: EdgeStyle): boolean {
  return style !== 'none'
}

/**
 * The axis-aligned box a connector's drawn path stays inside, given its
 * anchors — what the culler indexes.
 *
 * For `tiered` and `spoke` that is exactly the rectangle the two anchors span:
 * an elbow's legs both run along an edge of it, and a straight line is its
 * diagonal. `folder` is the same rectangle, because its spine runs down the
 * parent-side x and its stub across the child-side y, so it too stays within
 * the two anchors' span.
 */
export function edgeBBox(a: EdgeAnchors): { x: number; y: number; w: number; h: number } {
  const x0 = a.px < a.cx ? a.px : a.cx
  const x1 = a.px > a.cx ? a.px : a.cx
  const y0 = a.py < a.cy ? a.py : a.cy
  const y1 = a.py > a.cy ? a.py : a.cy
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** The box a rail stays inside — it reaches out to its gutter, past both anchors. */
export function railBBox(points: readonly number[]): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let q = 0; q + 1 < points.length; q += 2) {
    const x = points[q]!
    const y = points[q + 1]!
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/**
 * An extra link — see `Options.links` in core — as a path in world units,
 * flattened into one number array so the canvas and the SVG export walk the
 * same thing: an opcode, then its points. `LINK_MOVE x y`, `LINK_LINE x y`,
 * `LINK_QUAD cx cy x y`, `LINK_CUBIC c1x c1y c2x c2y x y`.
 */
export const LINK_MOVE = 0
export const LINK_LINE = 1
export const LINK_QUAD = 2
export const LINK_CUBIC = 3

/**
 * How far along a box's side a link attaches, from the middle toward the
 * other end of the link, as a fraction of that side. Off the middle because
 * the middle is where the box's own tree connectors attach, and a dashed line
 * laid over a solid one disappears into it. The `from` end and the `to` end
 * sit at different fractions so that two links between the same pair, one
 * each way, come out as two paths rather than one.
 */
export const LINK_PORT_FROM = 0.3
export const LINK_PORT_TO = 0.18

/**
 * Where a link runs across the gap between two rows, as a fraction of that
 * gap measured from the upper row — one per link through that gap, in turn
 * (see `linkPaths`), so two links through the same gap run side by side
 * instead of on top of each other. The tree's own crossbars run down the
 * middle (`0.5`), so every lane keeps clear of it; the first two sit a third
 * of the way in from each row, which leaves the leg into a box long enough
 * to turn smoothly and still arrive straight.
 */
export const LINK_LANES: readonly number[] = [0.3, 0.7, 0.2, 0.8, 0.12, 0.88]

/**
 * How far a spoke or sector link bows away from the straight line between
 * its ends, as a fraction of that line's length — a wheel has no rows to route
 * along, so the link is an arc laid over it.
 */
export const LINK_BOW = 0.2

/**
 * Routes one extra link, the way the chart's own connectors run, so it reads
 * as a second line of the same tree rather than a scribble over it:
 *
 * - **Rows** (`tiered`, `bezier`, `none`): out of the box toward the other
 *   end, into the gap between the rows, along it, and into the other box —
 *   an elbow with rounded corners, like a dotted-line report on a printed org
 *   chart. Between two rows it runs in the gap above the lower box; within
 *   one row, in the gap above that row. Either way along one of `LINK_LANES`, clear
 *   of the tree's crossbars and never through a card in either row.
 * - **A list** (`folder`): a bracket out beyond the rows' trailing edge, so it
 *   never crosses the names.
 * - **A wheel** (`spoke`, or `sectors` for a sunburst): an arc bowed to the
 *   left of `from -> to`, ends on the boxes' edges (or a sector's middle).
 *
 * `parent` is the frame's parent array, for the size of the gap above a box;
 * `slot` is the link's position in the list, which picks its lane.
 * `sectors` uses `Frame.sectors`' layout; `null` for rectangular layouts.
 */
export function linkPath(
  boxes: Float64Array,
  parent: Int32Array,
  sectors: Float64Array | null,
  from: number,
  to: number,
  style: EdgeStyle,
  horizontal: boolean,
  rtl: boolean,
  slot: number,
  stacked: Uint8Array | null = null,
): number[] {
  if (sectors !== null || style === 'spoke') return arcLink(boxes, sectors, from, to)
  if (stacked !== null && ((stacked[from] ?? 0) !== 0 || (stacked[to] ?? 0) !== 0)) {
    return stackLink(boxes, from, to, rtl, slot)
  }
  if (style === 'folder') return listLink(boxes, from, to, rtl, slot)
  return rowLink(boxes, parent, from, to, horizontal, LINK_LANES[slot % LINK_LANES.length]!)
}

/**
 * Every link in `links` (pairs, as `Frame.links`) routed, with the slot each
 * one was given: on a chart of rows, its turn among the links crossing the
 * same gap, which picks its lane and where its label sits; elsewhere, its
 * turn among all of them. Canvas and SVG both route through here, so both
 * hand out the same lanes.
 */
export function linkPaths(
  boxes: Float64Array,
  parent: Int32Array,
  sectors: Float64Array | null,
  links: Int32Array,
  style: EdgeStyle,
  horizontal: boolean,
  rtl: boolean,
  stacked: Uint8Array | null = null,
): { paths: number[][]; slots: number[] } {
  const rows = sectors === null && style !== 'spoke' && style !== 'folder'
  const taken = new Map<number, number>()
  const paths: number[][] = []
  const slots: number[] = []
  for (let l = 0; l + 1 < links.length; l += 2) {
    const from = links[l]!
    const to = links[l + 1]!
    let slot = l / 2
    if (rows) {
      const key = Math.round(rowChannel(boxes, from, to, horizontal) * 1000)
      slot = taken.get(key) ?? 0
      taken.set(key, slot + 1)
    }
    slots.push(slot)
    paths.push(linkPath(boxes, parent, sectors, from, to, style, horizontal, rtl, slot, stacked))
  }
  return { paths, slots }
}

/** Which gap a row link runs through, named by the near side of the row
 * below it — the same choice `rowLink` makes. */
function rowChannel(boxes: Float64Array, from: number, to: number, horizontal: boolean): number {
  const A = horizontal ? 0 : 1
  const a0 = (i: number): number => boxes[i * 4 + A]!
  const a1 = (i: number): number => boxes[i * 4 + A]! + boxes[i * 4 + A + 2]!
  if (a1(from) <= a0(to)) return a0(to)
  if (a1(to) <= a0(from)) return a0(from)
  return Math.min(a0(from), a0(to))
}

/**
 * The rows case, worked in growth-axis terms: `a` along the growth axis
 * (down a top-down chart), `c` across it. `horizontal` swaps which of x and y
 * each one is.
 */
function rowLink(
  boxes: Float64Array,
  parent: Int32Array,
  from: number,
  to: number,
  horizontal: boolean,
  laneAt: number,
): number[] {
  const A = horizontal ? 0 : 1
  const C = horizontal ? 1 : 0
  const a0 = (i: number): number => boxes[i * 4 + A]!
  const a1 = (i: number): number => boxes[i * 4 + A]! + boxes[i * 4 + A + 2]!
  const mid = (i: number): number => boxes[i * 4 + C]! + boxes[i * 4 + C + 2]! / 2
  const across = (i: number): number => boxes[i * 4 + C + 2]!
  // The gap above a box: down from its parent's far side. A root has none, so
  // it borrows its own depth, which is the right order of size.
  const gapAbove = (i: number): number => {
    const p = parent[i]!
    const g = p < 0 ? 0 : a0(i) - a1(p)
    return g > 0 ? g : a1(i) - a0(i)
  }

  // Toward the other end; a link straight down a column leans the same way at
  // both ends so it still clears the connector in the middle.
  const fc = mid(from)
  const tc = mid(to)
  const side = tc > fc ? 1 : tc < fc ? -1 : 1
  const sc = fc + side * across(from) * LINK_PORT_FROM
  const ec = tc - (tc === fc ? -1 : side) * across(to) * LINK_PORT_TO

  let sa: number, ea: number, lane: number
  if (a1(from) <= a0(to)) {
    // `to` is a row further on: out of `from`'s far side, along the gap above
    // `to`, into its near side.
    sa = a1(from)
    ea = a0(to)
    lane = ea - gapAbove(to) * (1 - laneAt)
  } else if (a1(to) <= a0(from)) {
    sa = a0(from)
    ea = a1(to)
    lane = sa - gapAbove(from) * (1 - laneAt)
  } else {
    // One row: up off both into the gap above it.
    sa = a0(from)
    ea = a0(to)
    const top = Math.min(sa, ea)
    lane = top - Math.min(gapAbove(from), gapAbove(to)) * (1 - laneAt)
  }

  const pt = (a: number, c: number): [number, number] => (horizontal ? [a, c] : [c, a])
  const run = Math.abs(ec - sc)
  // At most half of each leg into a box, so the leg always ends in a straight
  // stretch: an arrowhead sits on that, square to the box, rather than on
  // the bend — which reads as the line snapping into the card at the last
  // moment.
  const r = Math.min(Math.abs(lane - sa) / 2, Math.abs(lane - ea) / 2, run / 2)
  const out: number[] = [LINK_MOVE, ...pt(sa, sc)]
  if (r <= 1e-9) {
    out.push(LINK_LINE, ...pt(lane, sc), LINK_LINE, ...pt(lane, ec), LINK_LINE, ...pt(ea, ec))
    return out
  }
  // Two rounded corners at (lane, sc) and (lane, ec).
  const toLane1 = Math.sign(lane - sa)
  const fromLane2 = Math.sign(ea - lane)
  const dir = Math.sign(ec - sc)
  out.push(
    LINK_LINE,
    ...pt(lane - toLane1 * r, sc),
    LINK_QUAD,
    ...pt(lane, sc),
    ...pt(lane, sc + dir * r),
    LINK_LINE,
    ...pt(lane, ec - dir * r),
    LINK_QUAD,
    ...pt(lane, ec),
    ...pt(lane + fromLane2 * r, ec),
    LINK_LINE,
    ...pt(ea, ec),
  )
  return out
}

/** The list case: out of each row's trailing edge, into the margin and back. */
function listLink(boxes: Float64Array, from: number, to: number, rtl: boolean, slot: number): number[] {
  const f = from * 4
  const t = to * 4
  const fy = boxes[f + 1]! + boxes[f + 3]! / 2
  const ty = boxes[t + 1]! + boxes[t + 3]! / 2
  const fx = rtl ? boxes[f]! : boxes[f]! + boxes[f + 2]!
  const tx = rtl ? boxes[t]! : boxes[t]! + boxes[t + 2]!
  // Each link a step further out than the last, so brackets nest instead of
  // running down the same line.
  const reach = Math.min(boxes[f + 3]!, boxes[t + 3]!) * (1 + (slot % 4) * 0.75)
  const x = rtl ? Math.min(fx, tx) - reach : Math.max(fx, tx) + reach
  return [LINK_MOVE, fx, fy, LINK_CUBIC, x, fy, x, ty, tx, ty]
}

/**
 * A link with an end in a stacked column (see `layout/stack.ts`). The rows
 * case would leave or enter such a card through its top or bottom, and the
 * card above or below it in the column is a few pixels away, so the line
 * would run through its neighbours. A column card is reached from the side
 * instead:
 *
 * - Both ends in one column: a bracket out beyond the column's trailing edge,
 *   as in a file list, kept short enough to stay inside the gap before the
 *   next column.
 * - Otherwise: out of the side facing the other end, a curve across, and into
 *   the side facing back — off the middle, toward the other end, like every
 *   other link port, so it does not land on the rail's tick at the middle.
 */
function stackLink(boxes: Float64Array, from: number, to: number, rtl: boolean, slot: number): number[] {
  const f = from * 4
  const t = to * 4
  const fw = boxes[f + 2]!
  const tw = boxes[t + 2]!
  const fh = boxes[f + 3]!
  const th = boxes[t + 3]!
  const fcx = boxes[f]! + fw / 2
  const tcx = boxes[t]! + tw / 2
  const fcy = boxes[f + 1]! + fh / 2
  const tcy = boxes[t + 1]! + th / 2
  if (Math.abs(fcx - tcx) < Math.min(fw, tw) / 2) {
    const fx = rtl ? boxes[f]! : boxes[f]! + fw
    const tx = rtl ? boxes[t]! : boxes[t]! + tw
    const reach = Math.min(fh, th) * 0.5 * (1 + (slot % 3) * 0.25)
    const x = rtl ? Math.min(fx, tx) - reach : Math.max(fx, tx) + reach
    return [LINK_MOVE, fx, fcy, LINK_CUBIC, x, fcy, x, tcy, tx, tcy]
  }
  const dir = tcx > fcx ? 1 : -1
  const fx = dir > 0 ? boxes[f]! + fw : boxes[f]!
  const tx = dir > 0 ? boxes[t]! : boxes[t]! + tw
  const vertical = tcy > fcy ? 1 : tcy < fcy ? -1 : 0
  const fy = fcy + vertical * fh * LINK_PORT_FROM
  const ty = tcy - vertical * th * LINK_PORT_TO
  const pull = Math.max(Math.abs(tx - fx) / 2, Math.min(fh, th) / 2)
  return [LINK_MOVE, fx, fy, LINK_CUBIC, fx + dir * pull, fy, tx - dir * pull, ty, tx, ty]
}

/** The wheel case: one quadratic arc. */
function arcLink(boxes: Float64Array, sectors: Float64Array | null, from: number, to: number): number[] {
  const centre = (i: number): { x: number; y: number } => {
    if (sectors !== null) {
      const s = i * 6
      const r0 = sectors[s + 2]!
      const r1 = sectors[s + 3]!
      const a0 = sectors[s + 4]!
      const a1 = sectors[s + 5]!
      // The hub is a full disc and has no middle other than its centre.
      const full = a1 - a0 >= Math.PI * 2 - 1e-9 && r0 <= 0
      const r = full ? 0 : (r0 + r1) / 2
      const a = (a0 + a1) / 2
      return { x: sectors[s]! + Math.cos(a) * r, y: sectors[s + 1]! + Math.sin(a) * r }
    }
    const b = i * 4
    return { x: boxes[b]! + boxes[b + 2]! / 2, y: boxes[b + 1]! + boxes[b + 3]! / 2 }
  }
  const a = centre(from)
  const b = centre(to)
  const dx = b.x - a.x
  const dy = b.y - a.y
  // Left of the direction of travel: (dy, -dx) rotated from (dx, dy).
  const qx = (a.x + b.x) / 2 + dy * LINK_BOW
  const qy = (a.y + b.y) / 2 - dx * LINK_BOW
  const toEdge = (c: { x: number; y: number }, i: number): { x: number; y: number } => {
    if (sectors !== null) return c
    const b4 = i * 4
    const hw = boxes[b4 + 2]! / 2
    const hh = boxes[b4 + 3]! / 2
    const ux = qx - c.x
    const uy = qy - c.y
    const tx = ux === 0 ? Infinity : hw / Math.abs(ux)
    const ty = uy === 0 ? Infinity : hh / Math.abs(uy)
    const t = Math.min(tx, ty, 1)
    return { x: c.x + ux * t, y: c.y + uy * t }
  }
  const s = toEdge(a, from)
  const e = toEdge(b, to)
  return [LINK_MOVE, s.x, s.y, LINK_QUAD, qx, qy, e.x, e.y]
}

/**
 * Where along a link its label sits — along its longest straight run, or its
 * whole length when it has none — by the link's slot — staggered like `LINK_LANES`, so two labels on neighbouring
 * lanes do not land on top of each other.
 */
export const LINK_LABEL_AT: readonly number[] = [0.5, 0.35, 0.65]

/**
 * Where a link's decorations go, from its `linkPath`: a point for its label
 * (`at` of the way along its longest straight run — see `LINK_LABEL_AT`), and
 * each end with the unit direction the path arrives in, from the path's own
 * tangent (for an arrowhead, whose tip sits on the end).
 */
export interface LinkMarks {
  mx: number
  my: number
  sx: number
  sy: number
  /** Direction INTO the `from` end, i.e. travelling backwards along the path. */
  sdx: number
  sdy: number
  ex: number
  ey: number
  /** Direction into the `to` end. */
  edx: number
  edy: number
  /** How long the straight stretch into each end is, in world units — what
   * an arrowhead has to fit on; see `linkArrowFit`. */
  sLeg: number
  eLeg: number
}

/**
 * Where a link's label goes when only part of the link is in view: its usual
 * spot (`linkMarks`' `mx`/`my`) if that is inside the rectangle, otherwise
 * the point of the link in view nearest to it — so the label stays put until
 * its spot reaches the edge, then sticks there and slides along the link as
 * the view moves, without ever jumping. `null` when no straight stretch is in
 * view at all. World units throughout.
 */
export function linkLabelPoint(
  d: readonly number[],
  at: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): { x: number; y: number } | null {
  const m = linkMarks(d, at)
  if (m.mx >= minX && m.mx <= maxX && m.my >= minY && m.my <= maxY) return { x: m.mx, y: m.my }
  let best: { x: number; y: number } | null = null
  let bestDistance = Infinity
  let px = 0
  let py = 0
  for (let j = 0; j < d.length;) {
    const op = d[j]!
    const n = op === LINK_CUBIC ? 3 : op === LINK_QUAD ? 2 : 1
    const x = d[j + n * 2 - 1]!
    const y = d[j + n * 2]!
    if (op === LINK_LINE) {
      // Liang–Barsky: the part of (px,py)->(x,y) inside the rectangle.
      const dx = x - px
      const dy = y - py
      let t0 = 0
      let t1 = 1
      const clip = (p: number, q: number): boolean => {
        if (p === 0) return q >= 0
        const r = q / p
        if (p < 0) t0 = Math.max(t0, r)
        else t1 = Math.min(t1, r)
        return t0 <= t1
      }
      if (clip(-dx, px - minX) && clip(dx, maxX - px) && clip(-dy, py - minY) && clip(dy, maxY - py)) {
        // The nearest point to the usual spot on the part in view.
        const len2 = dx * dx + dy * dy
        const along = len2 === 0 ? 0 : ((m.mx - px) * dx + (m.my - py) * dy) / len2
        const t = Math.min(t1, Math.max(t0, along))
        const x0 = px + dx * t
        const y0 = py + dy * t
        const distance = Math.hypot(x0 - m.mx, y0 - m.my)
        if (distance < bestDistance) {
          bestDistance = distance
          best = { x: x0, y: y0 }
        }
      }
    }
    px = x
    py = y
    j += 1 + n * 2
  }
  return best
}

const LINK_CURVE_STEPS = 8

export function linkMarks(d: readonly number[], at = 0.5): LinkMarks {
  // Every point the path names, control points included — a curve leaves its
  // start toward its first control point and arrives from its last, so these
  // give the true direction at each end however short the first leg is.
  const raw: Array<[number, number]> = []
  // The path as short straight runs, for measuring along it.
  const xs: number[] = []
  const ys: number[] = []
  // The longest straight segment, where a label reads best.
  let best = -1
  let bx0 = 0
  let by0 = 0
  let bx1 = 0
  let by1 = 0
  let x = 0
  let y = 0
  for (let j = 0; j < d.length;) {
    const op = d[j]!
    if (op === LINK_MOVE || op === LINK_LINE) {
      const nx = d[j + 1]!
      const ny = d[j + 2]!
      if (op === LINK_LINE) {
        const len = Math.hypot(nx - x, ny - y)
        if (len > best) {
          best = len
          bx0 = x
          by0 = y
          bx1 = nx
          by1 = ny
        }
      }
      x = nx
      y = ny
      raw.push([x, y])
      xs.push(x)
      ys.push(y)
      j += 3
      continue
    }
    const quad = op === LINK_QUAD
    const x0 = x
    const y0 = y
    for (let q = 0; q < (quad ? 2 : 3); q++) raw.push([d[j + 1 + q * 2]!, d[j + 2 + q * 2]!])
    for (let s = 1; s <= LINK_CURVE_STEPS; s++) {
      const t = s / LINK_CURVE_STEPS
      const u = 1 - t
      if (quad) {
        x = u * u * x0 + 2 * u * t * d[j + 1]! + t * t * d[j + 3]!
        y = u * u * y0 + 2 * u * t * d[j + 2]! + t * t * d[j + 4]!
      } else {
        x = u * u * u * x0 + 3 * u * u * t * d[j + 1]! + 3 * u * t * t * d[j + 3]! + t * t * t * d[j + 5]!
        y = u * u * u * y0 + 3 * u * u * t * d[j + 2]! + 3 * u * t * t * d[j + 4]! + t * t * t * d[j + 6]!
      }
      xs.push(x)
      ys.push(y)
    }
    j += quad ? 5 : 7
  }

  let mx: number
  let my: number
  if (best > 0) {
    // On the longest straight run — the lane, on a chart of rows — so the
    // label sits in the gap between rows rather than on a bend near a card.
    mx = bx0 + (bx1 - bx0) * at
    my = by0 + (by1 - by0) * at
  } else {
    // A curve throughout (a bracket, an arc): `at` of the way along it.
    const n = xs.length
    let total = 0
    for (let i = 1; i < n; i++) total += Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!)
    mx = xs[0]!
    my = ys[0]!
    let walked = 0
    for (let i = 1; i < n; i++) {
      const step = Math.hypot(xs[i]! - xs[i - 1]!, ys[i]! - ys[i - 1]!)
      if (walked + step >= total * at && step > 0) {
        const t = (total * at - walked) / step
        mx = xs[i - 1]! + (xs[i]! - xs[i - 1]!) * t
        my = ys[i - 1]! + (ys[i]! - ys[i - 1]!) * t
        break
      }
      walked += step
    }
  }

  const towards = (from: number, by: number): { dx: number; dy: number; leg: number } => {
    const [ex, ey] = raw[from]!
    for (let i = from + by; i >= 0 && i < raw.length; i += by) {
      const dx = ex - raw[i]![0]
      const dy = ey - raw[i]![1]
      const len = Math.hypot(dx, dy)
      if (len > 1e-9) return { dx: dx / len, dy: dy / len, leg: len }
    }
    return { dx: 0, dy: 1, leg: 0 }
  }
  const last = raw.length - 1
  const s = towards(0, 1)
  const e = towards(last, -1)
  return {
    mx,
    my,
    sx: raw[0]![0],
    sy: raw[0]![1],
    sdx: s.dx,
    sdy: s.dy,
    ex: raw[last]![0],
    ey: raw[last]![1],
    edx: e.dx,
    edy: e.dy,
    sLeg: s.leg,
    eLeg: e.leg,
  }
}

/** How much of a link is left when another node's links are in focus — see
 * `Frame.linkFocus`. */
/** Below this line height in screen pixels a link label is not drawn: too
 * small to read, and only clutter over cards that small. */
export const LINK_LABEL_MIN_PX = 8

/** The off-screen-end arrow — see the link pass in canvas2d.ts: how far
 * inside the view's edge its tip sits and its half-size before the line's
 * width, in screen pixels, and how strongly it is drawn. 8px from tip to back
 * on a 1px line: the size of a cursor's point, seen at a glance at the edge. */
export const LINK_EDGE_INSET = 6
export const LINK_EDGE_ARROW = 3.5
export const LINK_EDGE_ALPHA = 1
/** How quickly it turns to a new way, in seconds (about two thirds of the
 * turn). A core host keeps frames coming for `LINK_EDGE_TURN_FRAMES_S` after
 * the camera stops so the turn can finish. */
export const LINK_EDGE_TURN_S = 0.05
export const LINK_EDGE_TURN_FRAMES_S = 0.2
/** Width of the round-joined stroke that softens the arrow's corners. */
export const LINK_EDGE_ROUND = 1.5

export const LINK_FADED_ALPHA = 0.15

/** Arrowhead size in screen pixels, for a link drawn `width` pixels wide. */
export function linkArrowLength(width: number): number {
  return 5 + width * 3
}

/**
 * The arrowhead to draw on a straight leg `legPx` screen pixels long: full
 * size when it fits in about half the leg, smaller when it does not. A head
 * longer than its leg sits on the bend before it and reads as the line
 * snapping into the box — which is what a short leg at a far zoom does.
 */
export function linkArrowFit(width: number, legPx: number): number {
  return Math.max(Math.min(linkArrowLength(width), legPx * 0.55), width * 2)
}

/** Radius in screen pixels of the open ring on an end that stands in for a
 * hidden node — see `Frame.linkFolded`. */
export function linkRingRadius(width: number): number {
  return 2.5 + width
}

/** Arrow flags in `Frame.linkArrows`: a head on the `to` end, on the `from` end. */
export const LINK_ARROW_END = 1
export const LINK_ARROW_START = 2

/** Padding inside a link label's pill, in screen pixels. */
export const LINK_LABEL_PAD_X = 6
export const LINK_LABEL_PAD_Y = 2

/**
 * The box a connector INTO node `i` ends at, written to `out` as
 * `[x, y, w, h]`: the box of the group `i` heads, or its own card. To the tree
 * around it a group is one child — its box — so its parent's line stops at the
 * box's edge and the title strip stays clear. The connector OUT of a node
 * always leaves its card. True when it is a group's box — `edgeAnchors`'
 * `toBox`.
 */
export function childEndBox(
  out: Float64Array,
  boxes: ArrayLike<number>,
  i: number,
  groups: FrameGroups | null | undefined,
): boolean {
  const slot = groups === null || groups === undefined ? -1 : (groups.slotOf[i] ?? -1)
  const from = slot === -1 ? boxes : groups!.boxes
  const o = (slot === -1 ? i : slot) * 4
  out[0] = from[o]!
  out[1] = from[o + 1]!
  out[2] = from[o + 2]!
  out[3] = from[o + 3]!
  return slot !== -1
}
