import { describe, expect, it } from 'vitest'
import { DARK_THEME, DEFAULT_THEME, type Theme } from './theme.js'

type Rgb = [number, number, number]

/** `#rrggbb` or `rgba(r, g, b, a)` — the forms the themes use. */
function parse(colour: string): { rgb: Rgb; alpha: number } {
  const rgba = /^rgba?\(([^)]+)\)$/.exec(colour)
  if (rgba !== null) {
    const [r, g, b, a = 1] = rgba[1]!.split(',').map(Number)
    return { rgb: [r!, g!, b!], alpha: a }
  }
  return { rgb: [0, 2, 4].map((i) => parseInt(colour.slice(1 + i, 3 + i), 16)) as Rgb, alpha: 1 }
}

const over = (colour: string, under: Rgb): Rgb => {
  const { rgb, alpha } = parse(colour)
  return rgb.map((c, i) => c * alpha + under[i]! * (1 - alpha)) as Rgb
}

/** WCAG contrast ratio between two opaque colours. */
function contrast(a: Rgb, b: Rgb): number {
  const lum = (rgb: Rgb): number => {
    const [r, g, bl] = rgb.map((v) => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe.each([
  ['DEFAULT_THEME', DEFAULT_THEME],
  ['DARK_THEME', DARK_THEME],
] as [string, Theme][])('%s lines', (_name, theme) => {
  const surface = parse(theme.surface).rgb
  // A group's box over the page, and one inside another: the darkest and
  // the lightest a line can find itself on.
  const grounds: Rgb[] = [
    surface,
    over(theme.groupFill, surface),
    over(theme.groupFill, over(theme.groupFill, surface)),
  ]

  // 3:1, what WCAG asks of a graphic a chart cannot be read without — and
  // the off-screen arrows are drawn in these colours too.
  it('draws connectors and links at 3:1 or more on the page and in a group', () => {
    for (const ground of grounds) {
      expect(contrast(over(theme.edgeStroke, ground), ground)).toBeGreaterThanOrEqual(3)
      expect(contrast(over(theme.linkStroke, ground), ground)).toBeGreaterThanOrEqual(3)
    }
  })

  it('outlines a group more strongly than it fills it', () => {
    const fill = contrast(over(theme.groupFill, surface), surface)
    const stroke = contrast(over(theme.groupStroke, surface), surface)
    expect(stroke).toBeGreaterThanOrEqual(2)
    expect(stroke).toBeGreaterThan(fill)
  })
})
