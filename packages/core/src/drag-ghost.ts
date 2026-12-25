/**
 * The card that follows the cursor during a drag.
 *
 * The node being dragged stays where it is, dimmed (the engine's own
 * `dragGhostAlpha`), and a copy travels — which is the convention every file
 * manager and every tree editor uses, and for a reason worth stating: the
 * original is where the node still IS until you let go, and a drag you can
 * abandon has to leave something behind to abandon it to.
 *
 * The copy is a CLONE of the node's own overlay element rather than something
 * drawn for the occasion. A host's card can be anything — an avatar, a status
 * badge, a photo — and a ghost that approximated it would be a second card
 * design to keep in step with the first. Cloning means it looks exactly right
 * by construction, including whatever CSS the host wrote for it.
 *
 * Below the overlay LOD threshold there is no element to clone, because the
 * chart is drawing plain shapes; the ghost then falls back to a small label,
 * which is also all the canvas is showing at that zoom.
 *
 * A mouse points and the copy trails beside it. A finger covers what it points
 * at, so there the copy does the pointing: it rises clear of the finger, at the
 * size the card has on screen, and its middle is where the drop is aimed. See
 * through, since it lies over the drop preview.
 */

/** Room between the finger and the bottom of the card it carries, in screen
 * pixels: about the half of a fingertip that lies past the point of contact. */
const TOUCH_GAP_PX = 24
/** The furthest a card's middle rises above the finger. A tall card keeps its
 * lower part under the finger rather than aim somewhere far from it. */
const TOUCH_LIFT_MAX_PX = 72
const TOUCH_OPACITY = '0.65'

export interface DragGhost {
  /**
   * Starts following the pointer. `source` is the dragged node's own overlay
   * element, or `null` when the chart is zoomed out past the overlay
   * threshold. `count` above 1 adds a badge — a multi-node drag has to say how
   * many, or the viewer is holding an unknown quantity. `touch` is where a
   * finger pressed and the zoom the cards are drawn at; `null` for a mouse.
   */
  show(
    source: HTMLElement | null,
    label: string,
    count: number,
    touch: { x: number; y: number; scale: number } | null,
  ): void
  /** Follows the pointer, and answers where the drop is aimed. */
  move(screenX: number, screenY: number): { x: number; y: number }
  hide(): void
  destroy(): void
}

export function createDragGhost(host: HTMLElement): DragGhost {
  let element: HTMLDivElement | null = null
  /** The press a finger's drag began with, and how far its card will rise. */
  let touchFrom: { x: number; y: number; lift: number } | null = null

  const ensure = (): HTMLDivElement => {
    if (element !== null) return element
    element = document.createElement('div')
    element.className = 'klad-drag-ghost'
    // Inline rather than left to a stylesheet: these four are not styling
    // choices a host should be able to break. A ghost that intercepted its own
    // pointer events would swallow the drag that is drawing it, and one that
    // participated in layout would reflow the page it floats over.
    element.style.position = 'absolute'
    element.style.top = '0'
    element.style.left = '0'
    element.style.pointerEvents = 'none'
    element.style.zIndex = '20'
    host.appendChild(element)
    return element
  }

  return {
    show(source, label, count, touch) {
      const ghost = ensure()
      ghost.innerHTML = ''
      if (source === null) {
        const plain = document.createElement('div')
        plain.className = 'klad-drag-ghost-label'
        plain.textContent = label
        ghost.append(plain)
      } else {
        const clone = source.cloneNode(true) as HTMLElement
        // The original is positioned by the overlay against the camera; the
        // copy is positioned against the POINTER, so it must not carry the
        // transform that put the original where it was.
        clone.style.transform = ''
        clone.style.position = 'static'
        clone.style.opacity = ''
        ghost.append(clone)
      }
      if (count > 1) {
        const badge = document.createElement('span')
        badge.className = 'klad-drag-ghost-count'
        badge.textContent = String(count)
        ghost.append(badge)
      }
      ghost.hidden = false
      // `translate` places the ghost (see `move`), which leaves `transform` for
      // its size and centring: a stylesheet's `rotate` comes between the two and
      // must not swing the card off the point it aims at.
      ghost.style.opacity = touch === null ? '' : TOUCH_OPACITY
      ghost.style.transformOrigin = touch === null ? '' : '0 0'
      ghost.style.transform = ''
      touchFrom = null
      if (touch === null) return
      const scale = source === null ? 1 : touch.scale
      ghost.style.transform = `scale(${scale}) translate(-50%, -50%)`
      const lift = Math.min((ghost.offsetHeight * scale) / 2 + TOUCH_GAP_PX, TOUCH_LIFT_MAX_PX)
      touchFrom = { x: touch.x, y: touch.y, lift }
    },
    move(screenX, screenY) {
      if (element === null) return { x: screenX, y: screenY }
      if (touchFrom !== null) {
        // Rises as the finger travels, not at once: a finger that barely moved
        // still aims at the node it picked up, so letting go changes nothing.
        const travelled = Math.hypot(screenX - touchFrom.x, screenY - touchFrom.y)
        // Never off the top of the chart, where it would aim at what cannot be
        // seen.
        const y = Math.min(screenY, Math.max(0, screenY - Math.min(touchFrom.lift, travelled)))
        element.style.translate = `${screenX}px ${y}px`
        return { x: screenX, y }
      }
      // Offset from the cursor rather than centred on it: a ghost under the
      // pointer covers the very thing the drop preview is trying to show you.
      element.style.translate = `${screenX + 12}px ${screenY + 12}px`
      return { x: screenX, y: screenY }
    },
    hide() {
      if (element === null) return
      element.hidden = true
      element.innerHTML = ''
    },
    destroy() {
      element?.remove()
      element = null
    },
  }
}
