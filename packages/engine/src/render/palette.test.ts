import { describe, expect, it } from 'vitest'
import { computeNodeFills, DARK_PALETTE, DEFAULT_PALETTE, depthStep, inkOn, lift } from './palette.js'

const HUB = '#f0efec'
const OTHER = '#9c9c96'

/** WCAG relative luminance, for the ordering assertions below. */
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16)
  const chan = (v: number): number => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * chan((n >> 16) & 255) + 0.7152 * chan((n >> 8) & 255) + 0.0722 * chan(n & 255)
}

describe('depthStep', () => {
  it('returns the base colour untouched at depth 0', () => {
    for (const hex of DEFAULT_PALETTE) expect(depthStep(hex, 0)).toBe(hex)
  })

  it('gets monotonically lighter with depth', () => {
    for (const hex of DEFAULT_PALETTE) {
      let previous = luminance(hex)
      for (let d = 1; d <= 4; d++) {
        const next = luminance(depthStep(hex, d))
        expect(next).toBeGreaterThan(previous)
        previous = next
      }
    }
  })

  it('holds still past the cap rather than washing out to white', () => {
    for (const hex of DEFAULT_PALETTE.slice(0, 3)) {
      expect(depthStep(hex, 9)).toBe(depthStep(hex, 4))
    }
  })

  it('always produces a valid hex colour', () => {
    for (const hex of [...DEFAULT_PALETTE, ...DARK_PALETTE]) {
      for (let d = 0; d <= 6; d++) expect(depthStep(hex, d)).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('passes through anything it cannot parse, rather than mangling it', () => {
    // A host is free to put a CSS variable or a named colour in the palette
    // and take responsibility for depth itself.
    for (const value of ['currentColor', 'var(--brand)', 'rebeccapurple', 'rgb(1 2 3)']) {
      expect(depthStep(value, 3)).toBe(value)
    }
  })

  it('accepts three-digit hex', () => {
    expect(depthStep('#08f', 0)).toBe('#08f')
    expect(depthStep('#08f', 2)).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('inkOn', () => {
  const DARK = '#0b0b0b'
  const LIGHT = '#ffffff'

  it('picks whichever ink actually reads on the fill', () => {
    expect(inkOn('#ffffff', DARK, LIGHT)).toBe(DARK)
    expect(inkOn('#000000', DARK, LIGHT)).toBe(LIGHT)
  })

  it('picks per-fill across a whole palette rather than one ink for all', () => {
    // The point of the function: several categorical hues are mid-lightness,
    // and a single fixed label colour is unreadable on roughly half of them.
    const chosen = new Set(DEFAULT_PALETTE.map((hex) => inkOn(hex, DARK, LIGHT)))
    expect(chosen.size).toBe(2)
  })

  it('falls back to the dark ink for a fill it cannot parse', () => {
    expect(inkOn('var(--brand)', DARK, LIGHT)).toBe(DARK)
  })
})

describe('computeNodeFills', () => {
  /** Three branches under one root, each with a child and a grandchild. */
  function tree(branchCount: number) {
    const branchOf: number[] = [-1]
    const branchDepth: number[] = [0]
    for (let b = 0; b < branchCount; b++) {
      const root = branchOf.length
      branchOf.push(root, root, root)
      branchDepth.push(0, 1, 2)
    }
    return {
      count: branchOf.length,
      branchOf: Int32Array.from(branchOf),
      branchDepth: Int32Array.from(branchDepth),
    }
  }

  it('gives the root the hub colour, not a series colour', () => {
    const t = tree(3)
    const fills = computeNodeFills(t.count, t.branchOf, t.branchDepth, DEFAULT_PALETTE, OTHER, HUB)
    // The root is what the branches hang off, not one of them — giving it
    // slot 1 makes the first branch look like the root's continuation.
    expect(fills[0]).toBe(HUB)
    expect(fills[1]).not.toBe(HUB)
  })

  it('hands out slots in the order branches are first seen', () => {
    const t = tree(3)
    const fills = computeNodeFills(t.count, t.branchOf, t.branchDepth, DEFAULT_PALETTE, OTHER, HUB)
    expect(fills[1]).toBe(DEFAULT_PALETTE[0])
    expect(fills[4]).toBe(DEFAULT_PALETTE[1])
    expect(fills[7]).toBe(DEFAULT_PALETTE[2])
  })

  it('gives every node in one branch the same hue, stepped by depth', () => {
    const t = tree(2)
    const fills = computeNodeFills(t.count, t.branchOf, t.branchDepth, DEFAULT_PALETTE, OTHER, HUB)
    expect(fills[1]).toBe(DEFAULT_PALETTE[0])
    expect(fills[2]).toBe(depthStep(DEFAULT_PALETTE[0]!, 1))
    expect(fills[3]).toBe(depthStep(DEFAULT_PALETTE[0]!, 2))
    expect(luminance(fills[3]!)).toBeGreaterThan(luminance(fills[1]!))
  })

  it('folds branches past the last slot into one neutral, never cycling', () => {
    // Two branches sharing a hue is a lie about the data. A branch that is
    // visibly "not one of the named ones" is not.
    const t = tree(DEFAULT_PALETTE.length + 3)
    const fills = computeNodeFills(t.count, t.branchOf, t.branchDepth, DEFAULT_PALETTE, OTHER, HUB)
    const branchRoots = Array.from({ length: DEFAULT_PALETTE.length + 3 }, (_, b) => fills[1 + b * 3]!)
    expect(branchRoots.slice(0, DEFAULT_PALETTE.length)).toEqual([...DEFAULT_PALETTE])
    expect(branchRoots.slice(DEFAULT_PALETTE.length)).toEqual([OTHER, OTHER, OTHER])
    // And specifically: slot 1's colour appears for slot 1 and nowhere else.
    expect(branchRoots.filter((c) => c === DEFAULT_PALETTE[0]).length).toBe(1)
  })

  it('is stable — a node’s colour depends only on its own branch and depth', () => {
    // What makes a branch trackable through a drill-down. Rebuilding the same
    // structure must give the same answer, whatever else changed around it.
    const a = tree(3)
    const b = tree(5)
    const fillsA = computeNodeFills(a.count, a.branchOf, a.branchDepth, DEFAULT_PALETTE, OTHER, HUB)
    const fillsB = computeNodeFills(b.count, b.branchOf, b.branchDepth, DEFAULT_PALETTE, OTHER, HUB)
    expect(fillsB.slice(0, a.count)).toEqual(fillsA)
  })

  it('handles an empty tree', () => {
    expect(computeNodeFills(0, new Int32Array(0), new Int32Array(0), DEFAULT_PALETTE, OTHER, HUB)).toEqual([])
  })
})

describe('lift', () => {
  it('returns the base untouched at zero', () => {
    expect(lift('#3b82f6', 0)).toBe('#3b82f6')
  })

  it('lightens and darkens around the base', () => {
    const base = '#3b82f6'
    const lighter = lift(base, 0.12)
    const darker = lift(base, -0.12)
    expect(lighter).not.toBe(base)
    expect(darker).not.toBe(base)
    // Ordering is the whole contract: whatever the maths, up is up.
    const l = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16)
    expect(l(lighter)).toBeGreaterThan(l(base))
    expect(l(darker)).toBeLessThan(l(base))
  })

  it('stops short of both ends, so two lifted shapes stay apart', () => {
    expect(lift('#ffffff', 0.9)).not.toBe('#ffffff')
    expect(lift('#000000', -0.9)).toBe(lift('#0a0a0a', -0.9))
  })

  it('passes through anything it cannot parse, like depthStep', () => {
    expect(lift('currentColor', 0.2)).toBe('currentColor')
    expect(lift('var(--x)', -0.2)).toBe('var(--x)')
  })
})

describe('computeNodeFills with a drift', () => {
  // root, one branch, and three children of it at shifts -1, 0, 1.
  const branchOf = Int32Array.from([-1, 1, 1, 1, 1])
  const branchDepth = Int32Array.from([0, 0, 1, 1, 1])
  const shift = Float32Array.from([0, 0, -1, 0, 1])

  it('is the old colouring when the drift is zero', () => {
    const plain = computeNodeFills(5, branchOf, branchDepth, DEFAULT_PALETTE, OTHER, HUB)
    expect(computeNodeFills(5, branchOf, branchDepth, DEFAULT_PALETTE, OTHER, HUB, shift, 0)).toEqual(plain)
  })

  it('gives siblings different hues, and leaves the middle one and the branch alone', () => {
    const plain = computeNodeFills(5, branchOf, branchDepth, DEFAULT_PALETTE, OTHER, HUB)
    const drifted = computeNodeFills(5, branchOf, branchDepth, DEFAULT_PALETTE, OTHER, HUB, shift, 30)
    expect(drifted[1]).toBe(plain[1])
    expect(drifted[3]).toBe(plain[3])
    expect(drifted[2]).not.toBe(plain[2])
    expect(drifted[4]).not.toBe(plain[4])
    expect(drifted[2]).not.toBe(drifted[4])
  })

  it('keeps the lightness of the depth ramp: a hue turn is not a lighter or darker step', () => {
    const drifted = computeNodeFills(5, branchOf, branchDepth, DEFAULT_PALETTE, OTHER, HUB, shift, 30)
    const middle = luminance(drifted[3]!)
    // Luminance is not OKLab L, so allow for the difference between them.
    expect(Math.abs(luminance(drifted[2]!) - middle)).toBeLessThan(0.08)
    expect(Math.abs(luminance(drifted[4]!) - middle)).toBeLessThan(0.08)
  })
})
