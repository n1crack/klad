import { describe, expect, it } from 'vitest'
import { createKlad } from './index.js'

/**
 * `toBlob` and `print` are hard to unit test meaningfully: `toBlob` produces
 * an opaque, browser-encoded image and `print` drives an actual OS print
 * dialog neither vitest nor Playwright can observe. What IS checkable, and
 * what these tests check:
 *  - `toSVG` returns a well-formed document containing the expected node count.
 *  - `toBlob` resolves to a `Blob` of the requested MIME type and a
 *    plausible (non-trivial, size-scaling) byte size — not that its pixels
 *    are correct, which nothing short of a human looking at it can confirm.
 *  - `print` runs without throwing and would print a valid document. Its full
 *    iframe lifecycle is not asserted: in real Chromium the iframe's load fires
 *    synchronously during append and calls the frame window's print() before any
 *    stub can intercept, so the runner cannot observe it safely.
 */

const DATA = [
  { id: 'a', name: 'Root' },
  { id: 'b', parentId: 'a', name: 'Left' },
  { id: 'c', parentId: 'a', name: 'Right' },
  { id: 'd', parentId: 'b', name: 'Leaf' },
  { id: 'e', parentId: 'b', name: 'Leaf 2' },
]

function host(): HTMLElement {
  const el = document.createElement('div')
  el.style.width = '800px'
  el.style.height = '600px'
  document.body.appendChild(el)
  return el
}

function make(overrides: Record<string, unknown> = {}) {
  return createKlad(host(), {
    data: DATA,
    nodeSize: { w: 120, h: 48 },
    label: (item) => String(item.name ?? ''),
    worker: false,
    ...overrides,
  })
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)))

describe('KladApi.toSVG', () => {
  it('returns a well-formed SVG document with one <rect> per visible node', async () => {
    const chart = make()
    await nextFrame()
    const svg = chart.api.toSVG()
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg.endsWith('</svg>')).toBe(true)
    expect((svg.match(/<rect/g) ?? []).length).toBe(DATA.length)
    // Labels round-trip as real text, not lost/placeholder content.
    expect(svg).toContain('>Root<')
    expect(svg).toContain('>Leaf 2<')
    chart.destroy()
  })

  it('excludes collapsed branches from the node count', async () => {
    const chart = make()
    await nextFrame()
    chart.api.collapse('b')
    await nextFrame()
    const svg = chart.api.toSVG()
    // 'b' itself stays visible (collapsed, not hidden); its children 'd'/'e' do not.
    expect((svg.match(/<rect/g) ?? []).length).toBe(3)
    chart.destroy()
  })

  it('is a fresh snapshot, not a retained buffer, immediately after update()', async () => {
    const chart = make()
    await nextFrame()
    chart.update([{ id: 'x', name: 'Only' }], {})
    const svg = chart.api.toSVG()
    expect((svg.match(/<rect/g) ?? []).length).toBe(1)
    expect(svg).toContain('>Only<')
    chart.destroy()
  })

  it('honours a caller-supplied padding option', async () => {
    const chart = make()
    await nextFrame()
    const wide = chart.api.toSVG({ padding: 200 })
    const narrow = chart.api.toSVG({ padding: 0 })
    const widthOf = (svg: string): number => Number(/width="([\d.]+)"/.exec(svg)![1])
    expect(widthOf(wide)).toBeGreaterThan(widthOf(narrow))
    chart.destroy()
  })
})

describe('KladApi.toBlob', () => {
  it('resolves to a PNG Blob with a plausible, non-trivial size', async () => {
    const chart = make()
    await nextFrame()
    const blob = await chart.api.toBlob({ format: 'png' })
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('image/png')
    // A tiny 5-node chart still has to encode a real raster image — a few
    // hundred bytes at minimum rules out an empty/blank-canvas encode.
    expect(blob.size).toBeGreaterThan(200)
    chart.destroy()
  })

  it('resolves to a JPEG Blob when format is jpeg', async () => {
    const chart = make()
    await nextFrame()
    const blob = await chart.api.toBlob({ format: 'jpeg' })
    expect(blob.type).toBe('image/jpeg')
    chart.destroy()
  })

  it('a larger scale produces a larger encoded image', async () => {
    const chart = make()
    await nextFrame()
    const small = await chart.api.toBlob({ format: 'png', scale: 1 })
    const large = await chart.api.toBlob({ format: 'png', scale: 4 })
    expect(large.size).toBeGreaterThan(small.size)
    chart.destroy()
  })
})

describe('KladApi.print', () => {
  // The full lifecycle — append iframe, load, call the frame window's print(),
  // remove on afterprint — cannot be driven here: in real Chromium the iframe's
  // load fires synchronously during appendChild and calls the frame's real
  // print(), which opens the OS dialog and blocks the runner before any stub can
  // intercept it. So this asserts the half that is observable and ours: print()
  // runs without throwing and builds a valid SVG document from the current tree.
  // The iframe plumbing is straight-line DOM with no branching worth a flaky
  // test to cover.
  it('runs without throwing and would print a valid document', async () => {
    const chart = make()
    await nextFrame()

    expect(() => chart.api.print()).not.toThrow()

    // The same serializer print() feeds the iframe is separately verified by
    // the toSVG tests above; here we confirm the document it would print has the
    // expected shape.
    const svg = chart.api.toSVG()
    expect(svg).toContain('<svg')
    expect((svg.match(/<text/g) ?? []).length).toBe(DATA.length)

    // Remove any iframe print() managed to append, so it does not leak into the
    // next test's document.
    for (const frame of Array.from(document.querySelectorAll('iframe'))) frame.remove()
    chart.destroy()
  })
})

describe('the group option', () => {
  const ORG = [
    { id: 'ceo', name: 'CEO' },
    { id: 'd', parentId: 'ceo', name: 'Dana', department: 'Design' },
    { id: 'd1', parentId: 'd', name: 'Ann', department: 'Design' },
    // No department, under Design: still in Design's box, no box of its own.
    { id: 'd2', parentId: 'd', name: 'Bo' },
    { id: 'e', parentId: 'ceo', name: 'Eve', department: 'R&D' },
    { id: 'e1', parentId: 'e', name: 'Finn', department: 'R&D' },
  ]
  const boxCount = (svg: string): number => (svg.match(/<path fill="[^"]+" stroke="[^"]+"/g) ?? []).length

  it('boxes and titles each group once, at its head', async () => {
    const chart = make({ data: ORG, group: (item: { department?: string }) => item.department })
    await nextFrame()
    const svg = chart.api.toSVG()
    expect(boxCount(svg)).toBe(2)
    expect(svg.match(/>Design<\/text>/g)).toHaveLength(1)
    expect(svg.match(/>R&amp;D<\/text>/g)).toHaveLength(1)
    expect(svg.match(/<text class="g"/g)).toHaveLength(2)
    chart.destroy()
  })

  it('paints a group in the colours it is given', async () => {
    const chart = make({
      data: ORG,
      group: (item: { department?: string }) =>
        item.department === 'Design'
          ? { title: 'Design', fill: 'rgba(59, 130, 246, 0.12)', titleColor: '#1d4ed8' }
          : item.department,
    })
    await nextFrame()
    const svg = chart.api.toSVG()
    expect(boxCount(svg)).toBe(2)
    expect(svg).toContain('<path fill="rgba(59, 130, 246, 0.12)"')
    expect(svg).toMatch(/<text class="g" fill="#1d4ed8"[^>]*>Design<\/text>/)
    expect(svg).toMatch(/<text class="g" x="[^>]*>R&amp;D<\/text>/)
    chart.destroy()
  })

  it('exports no groups without the option', async () => {
    const chart = make({ data: ORG })
    await nextFrame()
    const svg = chart.api.toSVG()
    expect(boxCount(svg)).toBe(0)
    expect(svg).not.toContain('class="g"')
    chart.destroy()
  })

  it('reads the groups again on refresh', async () => {
    const answers: Record<string, string> = { d: 'Design', d1: 'Design' }
    const chart = make({ data: ORG, group: (item: { id: string }) => answers[item.id] })
    await nextFrame()
    expect(boxCount(chart.api.toSVG())).toBe(1)
    answers.e = 'Research'
    chart.api.refresh()
    await nextFrame()
    const svg = chart.api.toSVG()
    expect(boxCount(svg)).toBe(2)
    expect(svg).toContain('>Research</text>')
    chart.destroy()
  })
})
