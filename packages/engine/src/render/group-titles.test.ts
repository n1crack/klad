import { describe, expect, it } from 'vitest'
import { GROUP_PAD, GROUP_TITLE } from '../layout/groups.js'
import { placeGroupTitles, TITLE_HIDDEN, TITLE_IN_STRIP, TITLE_STUCK, type FrameGroups } from './groups.js'
import type { Camera } from '../viewport.js'

/** Where a group's title goes on screen: in its strip, pinned to the top of the view, or nowhere. */

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const groupsOf = (...rects: Rect[]): FrameGroups => ({
  boxes: Float64Array.from(rects.flatMap((r) => [r.x, r.y, r.w, r.h])),
  titles: rects.map(() => 'T'),
  styles: rects.map(() => null),
  alpha: new Float32Array(rects.length).fill(1),
  count: rects.length,
  slotOf: new Int32Array(0),
})

function place(groups: FrameGroups, camera: Camera, w = 800, h = 600) {
  const out = placeGroupTitles(groups, camera, w, h, null)
  return Array.from({ length: groups.count }, (_, s) => ({
    x0: out[s * 4]!,
    x1: out[s * 4 + 1]!,
    cy: out[s * 4 + 2]!,
    state: out[s * 4 + 3]!,
  }))
}

const BOX = { x: 100, y: 100, w: 300, h: 400 }
/** Half the strip a title takes on screen at zoom 1. */
const HALF = GROUP_TITLE / 2

describe('placeGroupTitles', () => {
  it('leaves a title in its strip while the strip is on screen', () => {
    const [t] = place(groupsOf(BOX), { x: 0, y: 0, k: 1 })
    expect(t).toEqual({
      x0: BOX.x + GROUP_PAD,
      x1: BOX.x + BOX.w - GROUP_PAD,
      cy: BOX.y + GROUP_PAD + HALF,
      state: TITLE_IN_STRIP,
    })
  })

  it('pins the title to the top of the view while the box is still there', () => {
    const [t] = place(groupsOf(BOX), { x: 0, y: -300, k: 1 })
    expect(t!.state).toBe(TITLE_STUCK)
    expect(t!.cy).toBe(4 + HALF)
  })

  it('goes up with the box once the box’s bottom reaches it, and is gone with it', () => {
    // The box ends 40px into the view: the title rides on its bottom padding.
    const [t] = place(groupsOf(BOX), { x: 0, y: -460, k: 1 })
    expect(t!.state).toBe(TITLE_STUCK)
    expect(t!.cy).toBe(40 - GROUP_PAD - HALF)
    expect(place(groupsOf(BOX), { x: 0, y: -495, k: 1 })[0]!.state).toBe(TITLE_HIDDEN)
  })

  it('keeps the title in the part of the box that is in view', () => {
    const left = place(groupsOf(BOX), { x: -200, y: 0, k: 1 })[0]!
    expect(left.x0).toBe(GROUP_PAD)
    expect(left.x1).toBe(BOX.x + BOX.w - 200 - GROUP_PAD)
    const right = place(groupsOf(BOX), { x: 500, y: 0, k: 1 })[0]!
    expect(right.x0).toBe(BOX.x + 500 + GROUP_PAD)
    expect(right.x1).toBe(800 - GROUP_PAD)
  })

  it('hides the title of a box that is off screen', () => {
    for (const camera of [
      { x: -500, y: 0, k: 1 },
      { x: 800, y: 0, k: 1 },
      { x: 0, y: -600, k: 1 },
      { x: 0, y: 600, k: 1 },
    ]) {
      expect(place(groupsOf(BOX), camera)[0]!.state).toBe(TITLE_HIDDEN)
    }
  })

  it('stacks a stuck inner title under the outer one', () => {
    const outer = { x: 0, y: 0, w: 600, h: 1000 }
    const inner = { x: 50, y: 100, w: 400, h: 600 }
    const [o, i] = place(groupsOf(outer, inner), { x: 0, y: -300, k: 1 })
    expect(o!.state).toBe(TITLE_STUCK)
    expect(o!.cy).toBe(4 + HALF)
    expect(i!.state).toBe(TITLE_STUCK)
    expect(i!.cy).toBe(4 + HALF * 2 + HALF)
  })

  it('moves an inner title out from under a stuck outer one', () => {
    // The inner strip is on screen but under the outer title.
    const outer = { x: 0, y: 0, w: 600, h: 1000 }
    const inner = { x: 50, y: 310, w: 400, h: 600 }
    const [, i] = place(groupsOf(outer, inner), { x: 0, y: -300, k: 1 })
    expect(i!.state).toBe(TITLE_STUCK)
    expect(i!.cy).toBe(4 + HALF * 2 + HALF)
  })

  it('shrinks the strip and its padding with the chart when zoomed out', () => {
    const [t] = place(groupsOf(BOX), { x: 0, y: -150, k: 0.5 })
    expect(t!.state).toBe(TITLE_STUCK)
    expect(t!.cy).toBe(4 + HALF * 0.5)
    expect(t!.x0).toBe(BOX.x * 0.5 + GROUP_PAD * 0.5)
  })

  it('reuses the buffer it is given', () => {
    const buffer = new Float64Array(16)
    expect(placeGroupTitles(groupsOf(BOX), { x: 0, y: 0, k: 1 }, 800, 600, buffer)).toBe(buffer)
  })
})
