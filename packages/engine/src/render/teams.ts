/**
 * The boxes `teamBoxes` draws behind each team — a manager and the people
 * under them — shared by the canvas renderer and the SVG export so the two
 * cannot disagree about where they are.
 */
import { STACK_NONE } from '../layout/stack.js'
import type { FrameStack } from './edge-geometry.js'

/**
 * World units between a team's cards and the edge of its box. The layout
 * spreads cards by twice this across the row while boxes are on, so two
 * neighbouring boxes keep the usual `spacingX` between them.
 */
export const TEAM_PAD = 8

/** Which side of a team rectangle is square, where it joins the other one. */
export const TEAM_FLAT_NONE = 0
export const TEAM_FLAT_TOP = 1
export const TEAM_FLAT_RIGHT = 2
export const TEAM_FLAT_BOTTOM = 3
export const TEAM_FLAT_LEFT = 4

/**
 * Every team's box, as rectangles — `[x, y, w, h, flat]` each, world units,
 * `flat` one of the `TEAM_FLAT_*` sides. A box is two rectangles filled as
 * one: the manager's card, and the band their people sit in, joined across
 * the gap between them. Not one rectangle round both, because a closed card
 * beside the manager packs in over the room under it, and a single rectangle
 * would take that card into the team.
 *
 * A team is a manager whose people on screen are all leaves — nobody under
 * them open — or, in stacked columns (`stack`), a column's head and everyone
 * listed under it, the rail beside the column and the bus feeding it
 * included. A manager of managers gets no box: the teams under them
 * do, and boxes inside boxes would only be noise.
 *
 * `boxes` and `parent` are a frame's: one entry per node of the visible tree.
 */
export function teamShapes(
  boxes: Float64Array,
  parent: Int32Array,
  stack: FrameStack | null,
  horizontal: boolean,
  rtl: boolean,
): number[] {
  const n = parent.length
  const kinds = stack?.kinds ?? null
  const open = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (parent[i] !== -1) open[parent[i]!] = 1
  // Each node's team, by its manager's index, or -1; and the managers with
  // someone open under them, who are no team.
  const team = new Int32Array(n).fill(-1)
  const manages = new Uint8Array(n)
  const column = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    let p = parent[i]!
    if (p === -1) continue
    if (kinds !== null && (kinds[i] ?? STACK_NONE) !== STACK_NONE) {
      // In a column: the team is its head, the nearest ancestor outside one.
      while ((kinds[p] ?? STACK_NONE) !== STACK_NONE && parent[p] !== -1) p = parent[p]!
      team[i] = p
      column[p] = 1
    } else if (open[i] === 1) manages[p] = 1
    else team[i] = p
  }
  // The band each team's people sit in.
  const band = new Float64Array(n * 4).fill(NaN)
  for (let i = 0; i < n; i++) {
    const t = team[i]!
    if (t === -1 || manages[t] === 1) continue
    const x0 = boxes[i * 4]!
    const y0 = boxes[i * 4 + 1]!
    const x1 = x0 + boxes[i * 4 + 2]!
    const y1 = y0 + boxes[i * 4 + 3]!
    const b = t * 4
    if (Number.isNaN(band[b]!)) band.set([x0, y0, x1, y1], b)
    else {
      band[b] = Math.min(band[b]!, x0)
      band[b + 1] = Math.min(band[b + 1]!, y0)
      band[b + 2] = Math.max(band[b + 2]!, x1)
      band[b + 3] = Math.max(band[b + 3]!, y1)
    }
  }
  const out: number[] = []
  const pad = TEAM_PAD
  for (let t = 0; t < n; t++) {
    const b = t * 4
    if (Number.isNaN(band[b]!)) continue
    const px0 = boxes[b]!
    const py0 = boxes[b + 1]!
    const px1 = px0 + boxes[b + 2]!
    const py1 = py0 + boxes[b + 3]!
    let bx0 = band[b]! - pad
    let by0 = band[b + 1]! - pad
    let bx1 = band[b + 2]! + pad
    let by1 = band[b + 3]! + pad
    // A column hangs off a rail half a gutter before its cards, fed by a bus
    // under the head: the band reaches out and up to take both in.
    if (stack !== null && column[t] === 1) {
      if (rtl) bx1 += stack.gutter / 2
      else bx0 -= stack.gutter / 2
      by0 = Math.min(by0, py1 + stack.bus - pad)
    }
    // The manager's card, reaching into the band far enough to cover its
    // rounded corners — the side it joins on square.
    const reach = pad * 2
    if (horizontal) {
      if (band[b]! >= px1)
        out.push(px0 - pad, py0 - pad, bx0 + reach - (px0 - pad), py1 - py0 + pad * 2, TEAM_FLAT_RIGHT)
      else out.push(bx1 - reach, py0 - pad, px1 + pad - (bx1 - reach), py1 - py0 + pad * 2, TEAM_FLAT_LEFT)
    } else if (band[b + 1]! >= py1) {
      out.push(px0 - pad, py0 - pad, px1 - px0 + pad * 2, by0 + reach - (py0 - pad), TEAM_FLAT_BOTTOM)
    } else out.push(px0 - pad, by1 - reach, px1 - px0 + pad * 2, py1 + pad - (by1 - reach), TEAM_FLAT_TOP)
    out.push(bx0, by0, bx1 - bx0, by1 - by0, TEAM_FLAT_NONE)
  }
  return out
}

/** The calls `traceTeamShapes` makes — a canvas context's, or an SVG path builder's. */
export interface TeamPen {
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void
  closePath(): void
}

/**
 * Traces `shapes` (see `teamShapes`) to `pen`, each rectangle rounded by `r`
 * except on its flat side, mapped through `X`/`Y` to wherever it is drawn.
 */
export function traceTeamShapes(
  pen: TeamPen,
  shapes: readonly number[],
  r: number,
  X: (x: number) => number,
  Y: (y: number) => number,
): void {
  for (let s = 0; s + 4 < shapes.length; s += 5) {
    const x0 = X(shapes[s]!)
    const y0 = Y(shapes[s + 1]!)
    const x1 = X(shapes[s]! + shapes[s + 2]!)
    const y1 = Y(shapes[s + 1]! + shapes[s + 3]!)
    const flat = shapes[s + 4]!
    const lim = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2))
    // Top-left, top-right, bottom-right, bottom-left.
    const tl = flat === TEAM_FLAT_TOP || flat === TEAM_FLAT_LEFT ? 0 : lim
    const tr = flat === TEAM_FLAT_TOP || flat === TEAM_FLAT_RIGHT ? 0 : lim
    const br = flat === TEAM_FLAT_BOTTOM || flat === TEAM_FLAT_RIGHT ? 0 : lim
    const bl = flat === TEAM_FLAT_BOTTOM || flat === TEAM_FLAT_LEFT ? 0 : lim
    pen.moveTo(x0 + tl, y0)
    pen.lineTo(x1 - tr, y0)
    if (tr > 0) pen.quadraticCurveTo(x1, y0, x1, y0 + tr)
    pen.lineTo(x1, y1 - br)
    if (br > 0) pen.quadraticCurveTo(x1, y1, x1 - br, y1)
    pen.lineTo(x0 + bl, y1)
    if (bl > 0) pen.quadraticCurveTo(x0, y1, x0, y1 - bl)
    pen.lineTo(x0, y0 + tl)
    if (tl > 0) pen.quadraticCurveTo(x0, y0, x0 + tl, y0)
    pen.closePath()
  }
}
