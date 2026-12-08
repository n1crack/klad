import { describe, expect, it } from 'vitest'
import { STACK_CHILD, STACK_NONE, stackGeometry } from '../layout/stack.js'
import { TEAM_FLAT_BOTTOM, TEAM_FLAT_NONE, TEAM_FLAT_RIGHT, TEAM_PAD, teamShapes } from './teams.js'

/** `teamShapes` output as `{ x, y, w, h, flat }` objects. */
function shapes(
  boxes: number[],
  parent: number[],
  kinds: number[] | null = null,
  horizontal = false,
  rtl = false,
) {
  const flat = teamShapes(
    Float64Array.from(boxes),
    Int32Array.from(parent),
    kinds === null ? null : { kinds: Uint8Array.from(kinds), ...stackGeometry(16, 48) },
    horizontal,
    rtl,
  )
  const out: { x: number; y: number; w: number; h: number; flat: number }[] = []
  for (let s = 0; s < flat.length; s += 5) {
    out.push({ x: flat[s]!, y: flat[s + 1]!, w: flat[s + 2]!, h: flat[s + 3]!, flat: flat[s + 4]! })
  }
  return out
}

/** Whether box `i` of `boxes` lies inside any of `rects`, even in part. */
function touches(rects: ReturnType<typeof shapes>, boxes: number[], i: number): boolean {
  const [x, y, w, h] = boxes.slice(i * 4, i * 4 + 4) as [number, number, number, number]
  return rects.some((r) => x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y)
}

const P = TEAM_PAD

describe('teamShapes', () => {
  it('boxes a manager and their people: the card, joined to the band under it', () => {
    // A manager over two people.
    const boxes = [0, 0, 100, 50, -60, 100, 100, 50, 60, 100, 100, 50]
    const [card, band, ...rest] = shapes(boxes, [-1, 0, 0])
    expect(rest).toHaveLength(0)
    // The band round both people, padded.
    expect(band).toEqual({ x: -60 - P, y: 100 - P, w: 220 + 2 * P, h: 50 + 2 * P, flat: TEAM_FLAT_NONE })
    // The manager's card, padded, reaching down into the band past its
    // rounded corners — flat where it joins.
    expect(card!.x).toBe(-P)
    expect(card!.w).toBe(100 + 2 * P)
    expect(card!.y).toBe(-P)
    expect(card!.y + card!.h).toBe(band!.y + 2 * P)
    expect(card!.flat).toBe(TEAM_FLAT_BOTTOM)
  })

  it('gives a manager of managers no box, and each team under them one', () => {
    // 0 manages 1 and 2; 1 manages 3, 2 manages 4 and 5.
    const boxes = [
      100, 0, 100, 50, 0, 100, 100, 50, 200, 100, 100, 50, 0, 200, 100, 50, 150, 200, 100, 50, 270, 200, 100,
      50,
    ]
    const rects = shapes(boxes, [-1, 0, 0, 1, 2, 2])
    // Two teams, two rectangles each.
    expect(rects).toHaveLength(4)
    // The top manager is in neither.
    expect(touches(rects, boxes, 0)).toBe(false)
  })

  it('leaves a closed card beside the manager out of the box, over the room under it', () => {
    // 0's team spreads under 1, a closed sibling packed in beside 0.
    const boxes = [
      150, 0, 100, 50, 0, 0, 100, 50, 140, 0, 0, 0, 30, 100, 100, 50, 150, 100, 100, 50, 270, 100, 100, 50,
    ]
    // Root 2 (zero-size here) holds 0 and 1 as siblings; 3, 4 and 5 are 0's.
    const rects = shapes(boxes, [2, 2, -1, 0, 0, 0])
    expect(rects).toHaveLength(2)
    expect(touches(rects, boxes, 1)).toBe(false)
    for (const i of [0, 3, 4, 5]) expect(touches(rects, boxes, i)).toBe(true)
  })

  it('boxes a column with its head, the rail beside it and the bus feeding it included', () => {
    // A head with two people listed in a column, indented past its spine.
    const boxes = [0, 0, 100, 50, 24, 80, 100, 50, 24, 140, 100, 50]
    const rects = shapes(boxes, [-1, 0, 0], [STACK_NONE, STACK_CHILD, STACK_CHILD])
    expect(rects).toHaveLength(2)
    const band = rects[1]!
    const geo = stackGeometry(16, 48)
    // The rail runs half a gutter before the cards; the bus under the head.
    expect(band.x).toBe(24 - geo.gutter / 2 - P)
    expect(band.y).toBe(50 + geo.bus - P)
    expect(band.x + band.w).toBe(124 + P)
    expect(band.y + band.h).toBe(190 + P)
  })

  it('takes in the rail on the right of a right-to-left column', () => {
    const boxes = [100, 0, 100, 50, 76, 80, 100, 50, 76, 140, 100, 50]
    const band = shapes(boxes, [-1, 0, 0], [STACK_NONE, STACK_CHILD, STACK_CHILD], false, true)[1]!
    expect(band.x).toBe(76 - P)
    expect(band.x + band.w).toBe(176 + stackGeometry(16, 48).gutter / 2 + P)
  })

  it('joins the card to the band on its right in a chart that grows to the right', () => {
    const boxes = [0, 60, 100, 50, 160, 0, 100, 50, 160, 120, 100, 50]
    const [card] = shapes(boxes, [-1, 0, 0], null, true)
    expect(card!.flat).toBe(TEAM_FLAT_RIGHT)
    expect(card!.x + card!.w).toBe(160 - P + 2 * P)
  })
})
