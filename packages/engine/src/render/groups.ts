/**
 * Group boxes as the renderers see them: one rectangle and one title per
 * group, in the order they are painted — a group before the groups inside it.
 * The layout decides where they are (`layout/groups.ts`); the engine orients
 * them and moves them with the cards; this is what reaches canvas and SVG.
 */
import {
  GROUP_PAD,
  GROUP_TITLE,
  headStyle,
  headTitle,
  type GroupHead,
  type GroupStyle,
} from '../layout/groups.js'
import type { Camera } from '../viewport.js'
import { LINK_LABEL_MIN_PX } from './edge-geometry.js'
import { lineHeightOf } from './sector.js'

/** Where `traceGroupBox` draws: a canvas context, or an SVG path being built. */
export interface BoxPen {
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void
  closePath(): void
}

/**
 * Traces a group's box, `x0, y0` to `x1, y1` wherever it is drawn, its corners
 * rounded by `r` — no more than half its width or height. Shared by the canvas
 * and the SVG export, so the two draw the same box.
 */
export function traceGroupBox(pen: BoxPen, x0: number, y0: number, x1: number, y1: number, r: number): void {
  const c = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2))
  pen.moveTo(x0 + c, y0)
  pen.lineTo(x1 - c, y0)
  if (c > 0) pen.quadraticCurveTo(x1, y0, x1, y0 + c)
  pen.lineTo(x1, y1 - c)
  if (c > 0) pen.quadraticCurveTo(x1, y1, x1 - c, y1)
  pen.lineTo(x0 + c, y1)
  if (c > 0) pen.quadraticCurveTo(x0, y1, x0, y1 - c)
  pen.lineTo(x0, y0 + c)
  if (c > 0) pen.quadraticCurveTo(x0, y0, x0 + c, y0)
  pen.closePath()
}

export interface FrameGroups {
  /** `[x, y, w, h]` per group, world units, as drawn this frame. Outer before inner. */
  boxes: Float64Array
  /** Per group, its title. */
  titles: string[]
  /** Per group, its own colours, or `null` for the theme's. */
  styles: (GroupStyle | null)[]
  /** Per group, its opacity: below `1` only while it arrives or leaves. */
  alpha: Float32Array
  count: number
  /**
   * Per drawn node (pruned index): the slot in `boxes` of the group it heads,
   * or `-1`. A connector into a head ends at its group's box, not its card.
   */
  slotOf: Int32Array
}

/**
 * `FrameGroups` at rest, from the layout's per-node rectangles: one slot per
 * node that starts a group, in `order` — preorder, so outer before inner.
 */
export function collectGroups(
  rects: Float64Array,
  order: ArrayLike<number>,
  start: Uint8Array,
  headOf: (i: number) => GroupHead | null | undefined,
): FrameGroups {
  const n = start.length
  let count = 0
  for (let i = 0; i < n; i++) if (start[i] === 1) count++
  const boxes = new Float64Array(count * 4)
  const titles: string[] = []
  const styles: (GroupStyle | null)[] = []
  const slotOf = new Int32Array(n).fill(-1)
  let s = 0
  for (let k = 0; k < order.length; k++) {
    const i = order[k]!
    if (start[i] !== 1) continue
    boxes.set(rects.subarray(i * 4, i * 4 + 4), s * 4)
    const head = headOf(i)
    titles.push(head == null ? '' : headTitle(head))
    styles.push(headStyle(head))
    slotOf[i] = s++
  }
  return { boxes, titles, styles, alpha: new Float32Array(count).fill(1), count, slotOf }
}

/**
 * The scale a group title is drawn at, zoomed to `k`: with the chart, never
 * above its font's own size — and `0` once it is too small to read, like a
 * link label. One rule for the canvas and for the page's HTML titles.
 */
export function groupTitleScale(k: number, font: string): number {
  const scale = Math.min(1, k)
  return lineHeightOf(font) * scale >= LINK_LABEL_MIN_PX ? scale : 0
}

/** A stuck title's chip: its padding either side of the text, and how far inside the strip it stays. */
export const GROUP_CHIP_PAD = 8
export const GROUP_CHIP_INSET = 4

/** A title in its own strip at the top of its box. */
export const TITLE_IN_STRIP = 0
/** A title pinned below its strip — the strip has gone above the view, the box has not. */
export const TITLE_STUCK = 1
/** No title: its box is off screen, or too narrow on screen to hold one. */
export const TITLE_HIDDEN = -1
/** Screen pixels a title keeps from the view's left and right, and a stuck one from its top. */
const VIEW_INSET_X = GROUP_PAD
const VIEW_INSET_TOP = 4

/** Scratch for `placeGroupTitles`' stack of stuck titles: `[x0, x1, bottom]` each. */
const stuck: number[] = []

/**
 * Where each group's title goes on screen this frame, in screen pixels: per
 * slot `[x0, x1, cy, state]` — the room the text may take from `x0` to `x1`
 * (left-anchored text starts at `x0`, right-anchored ends at `x1`), its
 * centre line, and a `TITLE_*` state.
 *
 * A title stays readable while any of its box is: its room is cut to the part
 * of the box in view, and once its strip goes above the view it pins to the
 * top, inside the box, until the box's own bottom pushes it out. A stuck title
 * inside another stacks under the outer one. Groups are in paint order, outer
 * before inner, which is what lets one pass do the stacking.
 *
 * O(groups × stuck titles) — the second is the nesting depth on screen, a
 * handful. Writes into `out` when it is big enough, so a frame allocates nothing.
 */
export function placeGroupTitles(
  groups: FrameGroups,
  camera: Camera,
  viewW: number,
  viewH: number,
  out: Float64Array | null,
): Float64Array {
  const n = groups.count
  const result = out !== null && out.length >= n * 4 ? out : new Float64Array(n * 4)
  const { x: camX, y: camY, k } = camera
  // A title is never drawn bigger than its font, so its strip on screen is
  // never taller than the layout's — see the canvas's `titleScale`.
  const half = (GROUP_TITLE / 2) * Math.min(1, k)
  const pad = GROUP_PAD * k
  stuck.length = 0
  for (let s = 0; s < n; s++) {
    const o = s * 4
    const bx0 = groups.boxes[o]! * k + camX
    const by0 = groups.boxes[o + 1]! * k + camY
    const bx1 = bx0 + groups.boxes[o + 2]! * k
    const by1 = by0 + groups.boxes[o + 3]! * k
    result[o + 3] = TITLE_HIDDEN
    if (bx1 <= 0 || bx0 >= viewW || by1 <= 0 || by0 >= viewH) continue
    const x0 = Math.max(bx0 + pad, VIEW_INSET_X)
    const x1 = Math.min(bx1 - pad, viewW - VIEW_INSET_X)
    if (x1 <= x0) continue
    const home = by0 + (GROUP_PAD + GROUP_TITLE / 2) * k
    let top = VIEW_INSET_TOP
    for (let t = 0; t < stuck.length; t += 3) {
      if (stuck[t]! < x1 && stuck[t + 1]! > x0) top = Math.max(top, stuck[t + 2]!)
    }
    let cy = home
    let state = TITLE_IN_STRIP
    if (home - half < top) {
      const pinned = Math.min(top + half, by1 - pad - half)
      if (pinned > home) {
        cy = pinned
        state = TITLE_STUCK
      }
    }
    if (cy + half <= 0) continue
    if (state === TITLE_STUCK) stuck.push(x0, x1, cy + half)
    result[o] = x0
    result[o + 1] = x1
    result[o + 2] = cy
    result[o + 3] = state
  }
  return result
}
