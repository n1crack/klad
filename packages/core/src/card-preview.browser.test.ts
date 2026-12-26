import { afterEach, describe, expect, it } from 'vitest'
import { createKlad, type KladInstance, type Options } from './index.js'

const DATA = [
  { id: 'a', name: 'Root' },
  { id: 'b', parentId: 'a', name: 'Left' },
  { id: 'c', parentId: 'a', name: 'Right' },
  { id: 'd', parentId: 'b', name: 'Leaf' },
]

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)))
/** Past the hover delay and the frame that places the card. */
const HOVERED = 380

let chart: KladInstance
let host: HTMLElement

async function make(options: Partial<Options> = {}, zoom = 0.3): Promise<void> {
  host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:0;top:0;width:800px;height:600px'
  document.body.appendChild(host)
  chart = createKlad(host, {
    data: DATA,
    nodeSize: { w: 120, h: 48 },
    worker: false,
    renderNode: (element, { id, open, toggle }) => {
      element.innerHTML = `<button>${id}:${open}</button>`
      element.querySelector('button')!.onclick = toggle
    },
    ...options,
  })
  await nextFrame()
  chart.api.zoomTo(zoom)
  await wait(260)
}

afterEach(() => {
  chart.destroy()
  host.remove()
})

const card = () => host.querySelector<HTMLElement>('.klad-card-preview')
const shown = () => card()?.dataset.kladId ?? null
const cardRect = () => {
  const animation = card()!.getAnimations()[0]
  animation?.finish()
  return card()!.getBoundingClientRect()
}

/** A node's centre on screen, from the finished layout. */
const at = (id: string): { x: number; y: number } => {
  const { camera, rootScreenCentre } = chart.api.getState()
  // Two levels of two: b left of a, c right of it, d under b.
  const step = { x: (120 + 16) / 2, y: 48 + 48 }
  const offset = { a: [0, 0], b: [-1, 1], c: [1, 1], d: [-1, 2] }[id]!
  return {
    x: rootScreenCentre.x + offset[0]! * step.x * camera.k,
    y: rootScreenCentre.y + offset[1]! * step.y * camera.k,
  }
}

const fire = (type: string, p: { x: number; y: number }, extra: PointerEventInit = {}) =>
  (document.elementFromPoint(p.x, p.y) ?? host).dispatchEvent(
    new PointerEvent(type, { clientX: p.x, clientY: p.y, button: 0, pointerId: 1, bubbles: true, ...extra }),
  )
const move = async (p: { x: number; y: number }) => {
  fire('pointermove', p)
  await nextFrame()
  await nextFrame()
}
const tap = async (p: { x: number; y: number }, pointerType = 'mouse') => {
  fire('pointerdown', p, { pointerType })
  fire('pointerup', p, { pointerType })
  // What a finger sends as it lifts.
  if (pointerType === 'touch') host.dispatchEvent(new PointerEvent('pointerleave', { pointerType }))
  await nextFrame()
  await nextFrame()
  await nextFrame()
}
const escape = (target: EventTarget = host) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
const BACKGROUND = { x: 20, y: 580 }

describe('cardPreview', () => {
  it('is off by default, and draws nothing while the cards are on screen', async () => {
    await make()
    await move(at('a'))
    await tap(at('a'))
    await wait(HOVERED)
    expect(card()).toBeNull()
    chart.destroy()
    host.remove()

    await make({ cardPreview: 'both' }, 1)
    await move(at('a'))
    await tap(at('a'))
    await wait(HOVERED)
    expect(card()).toBeNull()
  })

  it('opens on hover after a delay, at full size, and goes when the pointer leaves it', async () => {
    await make({ cardPreview: 'hover' })
    await move(at('a'))
    expect(card()).toBeNull()
    await wait(HOVERED)
    expect(shown()).toBe('a')
    expect(cardRect().width).toBeCloseTo(120, 0)

    // Over the card but well off the node: still open, and still that node.
    const hovers: (string | null)[] = []
    chart.on('nodeHover', ({ id }) => hovers.push(id))
    const rect = cardRect()
    await move({ x: rect.left + 5, y: rect.bottom - 3 })
    await wait(HOVERED)
    expect(shown()).toBe('a')
    expect(hovers).toEqual([])

    await move(BACKGROUND)
    expect(card()).toBeNull()
    expect(hovers).toEqual([null])
  })

  it('does not open for a pointer that only passes, or leaves the chart', async () => {
    await make({ cardPreview: 'hover' })
    await move(at('a'))
    await move(BACKGROUND)
    await wait(HOVERED)
    expect(card()).toBeNull()

    await move(at('a'))
    host.dispatchEvent(new PointerEvent('pointerleave'))
    await wait(HOVERED)
    expect(card()).toBeNull()
  })

  it('opens on click without taking the click, and closes on one elsewhere', async () => {
    await make({ cardPreview: 'click', selection: true })
    const clicks: string[] = []
    chart.on('nodeClick', ({ id }) => clicks.push(id))

    await move(at('a'))
    await wait(HOVERED)
    expect(card()).toBeNull()

    await tap(at('a'))
    expect(shown()).toBe('a')
    expect(clicks).toEqual(['a'])
    expect(chart.api.getSelection()).toEqual(['a'])

    // Leaving it is not dismissing it.
    await move(BACKGROUND)
    expect(shown()).toBe('a')
    await tap(BACKGROUND)
    expect(card()).toBeNull()
  })

  it('takes a press on the card as one on its node, never on the node beneath', async () => {
    await make({ cardPreview: 'click', nodeSize: { w: 300, h: 200 } })
    const clicks: string[] = []
    chart.on('nodeClick', ({ id }) => clicks.push(id))
    const centre = at('a')
    await tap(centre)
    const rect = cardRect()
    // Far enough down the card to be over a child in the chart behind it.
    await wait(320)
    await tap({ x: rect.left + 100, y: rect.bottom - 20 })
    expect(clicks).toEqual(['a', 'a'])
    expect(shown()).toBe('a')
  })

  it("keeps the card's own buttons working, and redraws it", async () => {
    await make({ cardPreview: 'click' })
    await tap(at('b'))
    expect(card()!.textContent).toBe('b:true')
    card()!.querySelector('button')!.click()
    await wait(500)
    expect(shown()).toBe('b')
    expect(card()!.textContent).toBe('b:false')
  })

  it('takes a tap by finger as a click, and survives the finger lifting', async () => {
    await make({ cardPreview: 'both' })
    await tap(at('a'), 'touch')
    expect(shown()).toBe('a')
    await wait(HOVERED)
    expect(shown()).toBe('a')
    await tap(BACKGROUND, 'touch')
    expect(card()).toBeNull()
    chart.destroy()
    host.remove()

    // Hover only: the tap is the page's own, and brings no card with it.
    await make({ cardPreview: 'hover' })
    const clicks: string[] = []
    chart.on('nodeClick', ({ id }) => clicks.push(id))
    await tap(at('a'), 'touch')
    await wait(HOVERED)
    expect(clicks).toEqual(['a'])
    expect(card()).toBeNull()
  })

  it('shows one card at a time, inside the view', async () => {
    await make({ cardPreview: 'click' })
    const { camera } = chart.api.getState()
    chart.api.setView({
      ...chart.api.getView(),
      camera: { ...camera, x: camera.x - at('b').x + 4, y: camera.y - at('b').y + 4 },
    })
    await wait(300)
    await tap(at('b'))
    const rect = cardRect()
    expect(shown()).toBe('b')
    expect(rect.left).toBeGreaterThanOrEqual(0)
    expect(rect.top).toBeGreaterThanOrEqual(0)

    chart.api.fit()
    chart.api.zoomTo(0.3)
    await wait(300)
    await tap(at('d'))
    expect(shown()).toBe('d')
    // Clear of d's own card, which is 120 wide and centred on it.
    await tap(at('a'))
    expect(shown()).toBe('a')
    expect(host.querySelectorAll('.klad-card-preview').length).toBe(1)
  })

  it('shrinks a card larger than the view to fit it', async () => {
    await make({ cardPreview: 'click', nodeSize: { w: 1200, h: 300 } }, 0.1)
    const { x, y } = chart.api.getState().rootScreenCentre
    await tap({ x, y })
    const rect = cardRect()
    expect(rect.left).toBeGreaterThanOrEqual(0)
    expect(rect.right).toBeLessThanOrEqual(800)
  })

  it('closes on a pan, on a zoom, and when its node goes', async () => {
    await make({ cardPreview: 'click' })
    await tap(at('a'))
    fire('pointerdown', BACKGROUND)
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 60, clientY: 560, pointerId: 1 }))
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 60, clientY: 560, pointerId: 1 }))
    expect(card()).toBeNull()
    await wait(260)

    await tap(at('a'))
    expect(shown()).toBe('a')
    host.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, clientX: 20, clientY: 20, cancelable: true }))
    expect(card()).toBeNull()
    await nextFrame()

    await tap(at('d'))
    expect(shown()).toBe('d')
    chart.api.remove('d')
    await wait(100)
    expect(card()).toBeNull()
  })

  it('drags the node whose card was picked up, and puts the card away', async () => {
    await make({ cardPreview: 'click', dragAndDrop: true })
    const dropped: string[][] = []
    chart.on('nodeDrop', ({ ids, preventDefault }) => {
      dropped.push(ids)
      preventDefault()
    })
    await tap(at('d'))
    const rect = cardRect()
    const target = at('c')
    fire('pointerdown', { x: rect.right - 4, y: rect.bottom - 4 })
    for (const p of [{ x: rect.right + 10, y: rect.bottom }, target]) {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: p.x, clientY: p.y, pointerId: 1 }))
      await nextFrame()
    }
    expect(card()).toBeNull()
    window.dispatchEvent(
      new PointerEvent('pointerup', { clientX: target.x, clientY: target.y, pointerId: 1 }),
    )
    expect(dropped).toEqual([['d']])
  })

  it('follows keyboard focus, and Escape closes it before it clears anything', async () => {
    await make({ cardPreview: 'hover' })
    chart.api.highlight(['c'])
    const row = (id: string) => host.querySelector<HTMLElement>(`[data-orgchart-id="${id}"]`)!
    row('a').focus()
    await wait(260)
    expect(shown()).toBe('a')
    row('b').focus()
    await wait(260)
    expect(shown()).toBe('b')

    escape(row('b'))
    expect(card()).toBeNull()
    expect(chart.api.getState().highlighted).toEqual(['c'])

    row('a').focus()
    await wait(260)
    expect(shown()).toBe('a')
    row('a').blur()
    expect(card()).toBeNull()
  })

  it('stays closed after Escape until the pointer goes to another node', async () => {
    await make({ cardPreview: 'hover' })
    await move(at('a'))
    await wait(HOVERED)
    escape(document.body)
    expect(card()).toBeNull()
    await move({ x: at('a').x + 3, y: at('a').y })
    await wait(HOVERED)
    expect(card()).toBeNull()
    await move(BACKGROUND)
    await move(at('a'))
    await wait(HOVERED)
    expect(shown()).toBe('a')
  })

  it('gives the focus back on Escape without moving the camera', async () => {
    await make({ cardPreview: 'click' })
    await tap(at('d'))
    const { camera } = chart.api.getState()
    card()!.querySelector('button')!.focus()
    escape(document.activeElement!)
    expect(card()).toBeNull()
    expect(document.activeElement).toBe(host)
    await wait(260)
    expect(chart.api.getState().camera).toEqual(camera)

    // Reached from the keyboard, it goes back to the node, and stays closed.
    const row = host.querySelector<HTMLElement>('[data-orgchart-id="d"]')!
    row.focus()
    await wait(260)
    card()!.querySelector('button')!.focus()
    expect(shown()).toBe('d')
    escape(document.activeElement!)
    expect(document.activeElement).toBe(row)
    await wait(260)
    expect(card()).toBeNull()
  })

  it('does not animate when animation is off', async () => {
    await make({ cardPreview: 'click', animate: false })
    await tap(at('a'))
    expect(card()!.getAnimations()).toEqual([])
    chart.destroy()
    host.remove()
    await make({ cardPreview: 'click' })
    await tap(at('a'))
    expect(card()!.getAnimations().length).toBe(1)
  })
})

describe('api.dim', () => {
  const opacity = (id: string) =>
    host.querySelector<HTMLElement>(`.klad-overlay-node[data-klad-id="${id}"]`)!.style.opacity

  it('fades cards by id or predicate, again after the data changes, until cleared', async () => {
    await make({}, 1)
    chart.api.dim(['b'])
    await nextFrame()
    await nextFrame()
    expect(Number(opacity('b'))).toBeCloseTo(0.35)
    expect(opacity('a')).toBe('')

    chart.api.dim((item) => item.name === 'New')
    chart.api.add({ id: 'e', name: 'New' }, 'c')
    await wait(500)
    expect(opacity('b')).toBe('')
    expect(Number(opacity('e'))).toBeCloseTo(0.35)

    chart.api.dim(null)
    await nextFrame()
    await nextFrame()
    expect(opacity('e')).toBe('')
  })

  it('fades the names on the canvas when zoomed out', async () => {
    await make({ label: (item) => String(item.id) })
    const ctx = host.querySelector('canvas')!.getContext('2d')!
    const alphas = new Map<string, number>()
    const draw = ctx.fillText.bind(ctx)
    ctx.fillText = (text: string, x: number, y: number) => {
      alphas.set(text, ctx.globalAlpha)
      draw(text, x, y)
    }
    chart.api.dim(['b'])
    await nextFrame()
    await nextFrame()
    expect(alphas.get('b')).toBeCloseTo(0.35)
    expect(alphas.get('a')).toBe(1)
  })
})
