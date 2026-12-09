/**
 * Group boxes as the renderers see them: one rectangle and one title per
 * group, in the order they are painted — a group before the groups inside it.
 * The layout decides where they are (`layout/groups.ts`); the engine orients
 * them and moves them with the cards; this is what reaches canvas and SVG.
 */
import { headStyle, headTitle, type GroupHead, type GroupStyle } from '../layout/groups.js'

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
