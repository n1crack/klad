/**
 * The vertical scrollbar `Options.scroll` puts on the chart's right edge.
 *
 * A chart in scroll mode is read like a list — a file tree, say — and a list
 * that runs off the bottom of its box owes the reader the two things a native
 * scrollbar says at a glance: that there IS more, and how much of it is on
 * screen. The camera is not a scrolling element, so the browser has nothing to
 * draw one for; this is that bar, drawn in DOM over the canvas.
 *
 * It only reports and requests. Where the chart is scrolled to is the camera's
 * business (see `constrainCamera` in index.ts): this is told the scroll offset
 * and the room there is to scroll, and when it is dragged it asks for an
 * offset back, which the chart clamps and applies like any other camera move.
 *
 * Inline styles rather than a stylesheet, like the minimap: the library ships
 * no CSS, and a chart must work on a page that has never heard of it. The
 * class names are there so a host stylesheet can restyle it all the same.
 */
export interface ScrollbarCallbacks {
  /** The reader dragged the thumb or pressed the track: scroll to `offset`. */
  onScrollTo(offset: number): void
}

export interface Scrollbar {
  /**
   * `offset` is how far the content is scrolled from its top, `max` how far it
   * can be, `viewport` the height of the box it scrolls in — all screen px.
   * Cheap enough for every camera change: nothing is written that has not
   * changed.
   */
  update(offset: number, max: number, viewport: number): void
  destroy(): void
}

/** Inset from the host's edges, and the bar's width at rest and under the pointer. */
const INSET = 3
const WIDTH = 6
const WIDTH_HOVER = 9
/** Shorter than this and a thumb is hard to grab; a long list still gets one. */
const MIN_THUMB = 28

export function createScrollbar(host: HTMLElement, callbacks: ScrollbarCallbacks): Scrollbar {
  const track = document.createElement('div')
  track.className = 'klad-scrollbar'
  // Above the canvas and the overlay cards; the cards sit at their own
  // positions and a scrollbar under one would be a scrollbar you cannot grab.
  Object.assign(track.style, {
    position: 'absolute',
    top: `${INSET}px`,
    bottom: `${INSET}px`,
    right: `${INSET}px`,
    width: `${WIDTH_HOVER}px`,
    zIndex: '3',
    display: 'none',
    touchAction: 'none',
  } satisfies Partial<CSSStyleDeclaration>)

  const thumb = document.createElement('div')
  thumb.className = 'klad-scrollbar-thumb'
  // Neutral grey at partial alpha, so the one value reads on a light chart and
  // a dark one alike. Thin at rest, flush to the edge; wider under the pointer
  // and while held, which is the moment it needs to be easy to hit.
  Object.assign(thumb.style, {
    position: 'absolute',
    top: '0',
    right: '0',
    width: `${WIDTH}px`,
    borderRadius: '999px',
    background: 'rgba(128, 132, 148, 0.45)',
    transition: 'width 120ms ease, background-color 120ms ease',
    cursor: 'default',
  } satisfies Partial<CSSStyleDeclaration>)
  track.append(thumb)
  host.append(track)

  let offset = 0
  let max = 0
  let viewport = 0
  let thumbHeight = 0
  let shown = false
  let written = { top: -1, height: -1 }

  const travel = (): number => Math.max(1, track.clientHeight - thumbHeight)

  const emphasise = (on: boolean): void => {
    thumb.style.width = `${on ? WIDTH_HOVER : WIDTH}px`
    thumb.style.background = on ? 'rgba(128, 132, 148, 0.7)' : 'rgba(128, 132, 148, 0.45)'
  }

  let held: { pointerId: number; startY: number; startOffset: number } | null = null

  // Its own gestures, kept from the chart's: a press on the bar that also
  // reached the chart's input handler would start a pan of the chart under it.
  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    if (event.target !== thumb) {
      // A press on the track pages toward it, as a native bar does.
      const rect = thumb.getBoundingClientRect()
      const direction = event.clientY < rect.top ? -1 : 1
      callbacks.onScrollTo(offset + direction * viewport * 0.9)
      return
    }
    held = { pointerId: event.pointerId, startY: event.clientY, startOffset: offset }
    track.setPointerCapture(event.pointerId)
    emphasise(true)
  }
  const onPointerMove = (event: PointerEvent): void => {
    if (held === null || event.pointerId !== held.pointerId) return
    event.stopPropagation()
    callbacks.onScrollTo(held.startOffset + ((event.clientY - held.startY) * max) / travel())
  }
  const onPointerUp = (event: PointerEvent): void => {
    if (held === null || event.pointerId !== held.pointerId) return
    held = null
    if (!track.matches(':hover')) emphasise(false)
  }
  const onEnter = (): void => emphasise(true)
  const onLeave = (): void => {
    if (held === null) emphasise(false)
  }

  track.addEventListener('pointerdown', onPointerDown)
  track.addEventListener('pointermove', onPointerMove)
  track.addEventListener('pointerup', onPointerUp)
  track.addEventListener('pointercancel', onPointerUp)
  track.addEventListener('pointerenter', onEnter)
  track.addEventListener('pointerleave', onLeave)

  return {
    update(nextOffset, nextMax, nextViewport) {
      offset = nextOffset
      max = nextMax
      viewport = nextViewport
      // Nothing to scroll, nothing to show: a short list has no bar, as in
      // any scrolling box.
      const show = max > 0.5
      if (show !== shown) {
        shown = show
        track.style.display = show ? 'block' : 'none'
      }
      if (!show) return
      const trackHeight = track.clientHeight
      thumbHeight = Math.max(MIN_THUMB, (trackHeight * viewport) / (viewport + max))
      const top = Math.round(((trackHeight - thumbHeight) * Math.min(max, Math.max(0, offset))) / max)
      const height = Math.round(thumbHeight)
      if (top !== written.top) thumb.style.transform = `translateY(${top}px)`
      if (height !== written.height) thumb.style.height = `${height}px`
      written = { top, height }
    },
    destroy() {
      track.remove()
    },
  }
}
