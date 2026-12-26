import type { Camera, Theme } from '@klad/engine'

export type CardPreview = 'hover' | 'click' | 'both'

type Box = { x: number; y: number; w: number; h: number }

/** What opened the card, which is what may close it: a pointer leaving closes
 * only what a pointer opened, and a camera that follows the keyboard does not
 * close the card of the node it is going to. */
type OpenedBy = 'hover' | 'tap' | 'focus'

export interface CardPreviewCallbacks {
  /** The option as it applies now: `null` when off, or while the chart is
   * showing the cards themselves. */
  mode(): CardPreview | null
  /** Where the node is drawn now, and its box in the finished layout, both in
   * world units. `null` once it is not on the chart. */
  boxes(id: string): { now: Box; settled: Box } | null
  render(element: HTMLElement, id: string): void
  view(): { width: number; height: number }
  theme(): Theme
  animated(): boolean
  scheduleFrame(): void
  /** The card was escaped with the focus inside it. `id` is the node to give
   * it back to, or `null` where the keyboard did not come from one: focusing a
   * node's row moves the camera to it. */
  returnFocus(id: string | null): void
}

/** How long the pointer rests on a node before its card opens, so crossing the
 * chart does not set off every node on the way. */
const HOVER_DELAY_MS = 300
const GROW_MS = 160
/** Room kept between the card and the edge of the view, in screen px. */
const MARGIN = 8

/**
 * One node's full card at a readable size, for a chart zoomed out past the
 * point where it draws them — see `Options.cardPreview`.
 */
export function createCardPreview(container: HTMLElement, callbacks: CardPreviewCallbacks) {
  const element = document.createElement('div')
  // The overlay's own class too, so a stylesheet written for cards fits this one.
  element.className = 'klad-overlay-node klad-card-preview'
  Object.assign(element.style, {
    position: 'absolute',
    top: '0',
    left: '0',
    transformOrigin: '0 0',
    pointerEvents: 'auto',
    filter: 'drop-shadow(0 6px 18px rgba(0, 0, 0, 0.28))',
  })

  let openId: string | null = null
  let openedBy: OpenedBy = 'hover'
  let pendingId: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Escaped, and not to come straight back while the pointer is still there. */
  let dismissedId: string | null = null
  /** The focus is being handed back, which is not somebody arriving. */
  let returning = false
  /** Where the card is on screen; `null` until its first frame. */
  let rect: Box | null = null
  let growing: Animation | null = null

  const cancelPending = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    pendingId = null
  }

  const close = (): void => {
    cancelPending()
    openId = null
    rect = null
    growing?.cancel()
    growing = null
    element.remove()
  }

  const open = (id: string, by: OpenedBy): void => {
    cancelPending()
    openedBy = by
    if (id === openId) return
    close()
    openId = id
    dismissedId = null
    callbacks.scheduleFrame()
  }

  const onFocusOut = (event: FocusEvent): void => {
    // `openId`: taking the card away with the focus in it fires this too.
    if (openId === null || openedBy !== 'focus') return
    if (!element.contains(event.relatedTarget as Node | null)) close()
  }
  element.addEventListener('focusout', onFocusOut)

  return {
    close,
    cancelPending,

    /** The node whose card covers this point of the view, if one does. By
     * geometry rather than by event target: a card redrawn since the press has
     * left the pressed element behind. */
    idAt(x: number, y: number): string | null {
      if (rect === null) return null
      const inside = x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h
      return inside ? openId : null
    },

    /** The pointer is over this node, or its card, or neither. */
    hover(id: string | null): void {
      if (openId !== null && openedBy === 'hover' && id !== openId) close()
      if (id !== dismissedId) dismissedId = null
      if (id === pendingId) return
      cancelPending()
      const mode = callbacks.mode()
      if (id === null || openId !== null || id === dismissedId || mode === null || mode === 'click') return
      pendingId = id
      timer = setTimeout(() => {
        if (callbacks.mode() === null) cancelPending()
        else open(id, 'hover')
      }, HOVER_DELAY_MS)
    },

    tap(id: string | null): void {
      const mode = callbacks.mode()
      if (mode === null) return
      if (id !== null && mode !== 'hover') open(id, 'tap')
      else if (id !== openId) close()
    },

    focus(id: string): void {
      if (!returning && callbacks.mode() !== null) open(id, 'focus')
    },

    blur(to: EventTarget | null): void {
      if (openedBy === 'focus' && !element.contains(to as Node | null)) close()
    },

    /** The camera is being sent somewhere by a call, not by a hand. */
    cameraSent(): void {
      if (openedBy !== 'focus') close()
    },

    /** Escape. `false` when there was nothing to close. */
    dismiss(): boolean {
      const id = openId
      if (id === null) return false
      const hadFocus = element.contains(document.activeElement)
      close()
      dismissedId = id
      if (hadFocus) {
        returning = true
        callbacks.returnFocus(openedBy === 'focus' ? id : null)
        returning = false
      }
      return true
    },

    /** Called every frame, with the camera that frame was drawn with. */
    update(camera: Camera): void {
      if (openId === null) return
      const boxes = callbacks.mode() === null ? null : callbacks.boxes(openId)
      if (boxes === null || boxes.settled.w <= 0 || boxes.settled.h <= 0) {
        close()
        return
      }
      const { now, settled } = boxes
      const view = callbacks.view()
      // Full size, or as much of it as the view has room for.
      const scale = Math.max(
        0.01,
        Math.min(
          Math.max(1, camera.k),
          (view.width - MARGIN * 2) / settled.w,
          (view.height - MARGIN * 2) / settled.h,
        ),
      )
      const w = settled.w * scale
      const h = settled.h * scale
      const within = (at: number, size: number, room: number): number =>
        Math.max(MARGIN, Math.min(at - size / 2, room - MARGIN - size))
      rect = {
        x: within((now.x + now.w / 2) * camera.k + camera.x, w, view.width),
        y: within((now.y + now.h / 2) * camera.k + camera.y, h, view.height),
        w,
        h,
      }
      const theme = callbacks.theme()
      Object.assign(element.style, {
        width: `${settled.w}px`,
        height: `${settled.h}px`,
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0) scale(${scale})`,
        // What the canvas draws under a card, for one that relies on it.
        background: theme.nodeFill,
        borderRadius: `${theme.cornerRadius}px`,
        outline: `${theme.nodeStrokeWidth}px solid ${theme.nodeStroke}`,
        outlineOffset: `${-theme.nodeStrokeWidth / 2}px`,
      })
      element.dataset.kladId = openId
      callbacks.render(element, openId)
      if (element.parentNode === null) {
        container.appendChild(element)
        if (callbacks.animated()) {
          const from = `translate3d(${now.x * camera.k + camera.x}px, ${now.y * camera.k + camera.y}px, 0) scale(${(now.w * camera.k) / settled.w})`
          growing = element.animate([{ transform: from, opacity: 0 }, {}], {
            duration: GROW_MS,
            easing: 'cubic-bezier(0.2, 0, 0, 1)',
          })
        }
      }
    },

    destroy(): void {
      close()
      element.removeEventListener('focusout', onFocusOut)
    },
  }
}
