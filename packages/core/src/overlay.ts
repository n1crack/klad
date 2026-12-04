import { worldToScreen, type Camera } from '@klad/engine'

export interface OverlayItem {
  /** Source node index. */
  index: number
  id: string
}

export interface OverlayCallbacks {
  render(element: HTMLElement, item: OverlayItem): void
}

/**
 * Positions framework-rendered node elements over the canvas.
 *
 * Elements are pooled, not created per node: panning hands a free element to
 * a node coming on screen rather than destroying and recreating DOM, which is
 * what makes overlay approaches stutter.
 *
 * And a node KEEPS its element for as long as it stays on screen. The pool
 * used to be handed out by position in the frame's list, so one node entering
 * or leaving the view moved every node after it onto a different element:
 * each of those cards was re-rendered from scratch — a new portal's worth of
 * work in the framework adapters — on a frame where nothing about them had
 * changed, and the browser recorded the swap as layout shift (the same
 * element, now showing a different node at a different size). Keyed by id,
 * an element changes hands only when its node leaves.
 */
export function createOverlay(container: HTMLElement, callbacks: OverlayCallbacks) {
  /** Every element ever made, in creation order; free ones are reused first-made-first. */
  const pool: HTMLElement[] = []
  /**
   * What each element's inline style was last set to, by this module. Read
   * back from here rather than from `element.style`, which would parse the
   * property on every read; and compared before writing, because writing a
   * style property — even to the value it already has — invalidates the
   * element's style, and every card on screen was being rewritten on every
   * frame of a pan or a toggle whether or not it had moved.
   */
  const written = new WeakMap<
    HTMLElement,
    { width: string; height: string; transform: string; opacity: string }
  >()
  const write = (
    element: HTMLElement,
    width: string,
    height: string,
    transform: string,
    opacity: string,
  ): void => {
    let last = written.get(element)
    if (last === undefined) {
      last = { width: '', height: '', transform: '', opacity: '' }
      written.set(element, last)
    }
    if (last.width !== width) element.style.width = last.width = width
    if (last.height !== height) element.style.height = last.height = height
    if (last.transform !== transform) element.style.transform = last.transform = transform
    if (last.opacity !== opacity) element.style.opacity = last.opacity = opacity
  }
  /** Which element showed each node last frame. */
  let elementOf = new Map<string, HTMLElement>()

  const create = (): HTMLElement => {
    const element = document.createElement('div')
    element.className = 'klad-overlay-node'
    element.style.position = 'absolute'
    element.style.top = '0'
    element.style.left = '0'
    element.style.transformOrigin = '0 0'
    container.appendChild(element)
    pool.push(element)
    return element
  }

  /**
   * One element per item that has a box: the element it had last frame if it
   * had one, else a free one, else a new one. Free elements are the ones whose
   * node is not in this frame — handed out in pool order, so the same few are
   * recycled rather than the pool growing.
   */
  const assign = (
    items: readonly OverlayItem[],
    boxOf: (index: number) => { x: number; y: number; w: number; h: number } | null,
  ): { item: OverlayItem; box: { x: number; y: number; w: number; h: number }; element: HTMLElement }[] => {
    const next = new Map<string, HTMLElement>()
    const taken = new Set<HTMLElement>()
    const placed: {
      item: OverlayItem
      box: { x: number; y: number; w: number; h: number }
      element: HTMLElement | null
    }[] = []
    for (const item of items) {
      const box = boxOf(item.index)
      if (box === null) continue
      const kept = elementOf.get(item.id)
      if (kept !== undefined && !taken.has(kept)) {
        taken.add(kept)
        next.set(item.id, kept)
        placed.push({ item, box, element: kept })
      } else {
        placed.push({ item, box, element: null })
      }
    }
    let cursor = 0
    for (const entry of placed) {
      if (entry.element !== null) continue
      while (cursor < pool.length && taken.has(pool[cursor]!)) cursor++
      const element = cursor < pool.length ? pool[cursor++]! : create()
      taken.add(element)
      next.set(entry.item.id, element)
      entry.element = element
    }
    elementOf = next
    return placed as {
      item: OverlayItem
      box: { x: number; y: number; w: number; h: number }
      element: HTMLElement
    }[]
  }

  return {
    /**
     * `items` are the nodes to show; `boxes` and `sourceToBox` locate them.
     * Pass an empty list to clear the overlay without tearing the pool down.
     *
     * `alphaOf` reports the canvas's own per-node reveal alpha (1 for
     * anything not fading). A card MUST honour it: an expand holds newly
     * revealed nodes at alpha 0 for its whole first phase while their room is
     * being made, at a box that is still a zero-size point on the parent's
     * edge, so a card ignoring it paints its content — unclipped, since the
     * element it overflows is 0x0 — as a bubble hanging off the parent until
     * the reveal finally starts.
     *
     * `settledBoxOf` is the same node's box in the FINISHED layout, and it is
     * what the element is actually sized to; the interpolated box only decides
     * where it sits and how far it is scaled down. That split is the whole
     * difference between a card that GROWS and a card that REFLOWS. A DOM
     * element is not a drawing: give it the interpolated width and its text,
     * its padding and its avatar all re-wrap to whatever that width currently
     * is, so a reveal read as a full-size card pinned by its top-left corner
     * while the box caught up around it — the owner's "it looks like it comes
     * out of its own top-left". Laying it out ONCE at the size it will end up
     * and scaling that down to the interpolated size makes it grow the way the
     * canvas node beside it does, out of the point the reveal starts from.
     */
    update(
      items: readonly OverlayItem[],
      boxOf: (index: number) => { x: number; y: number; w: number; h: number } | null,
      camera: Camera,
      alphaOf: (index: number) => number,
      settledBoxOf: (index: number) => { x: number; y: number; w: number; h: number } | null = boxOf,
    ): void {
      const placed = assign(items, boxOf)
      for (const { item, box, element } of placed) {
        // An element that was idle last frame was detached (see the loop at
        // the end), not destroyed — the same object a caller may still hold a
        // reference to. Reattaching it is cheap; recreating it would not be
        // the same object.
        if (element.parentNode !== container) container.appendChild(element)
        const screen = worldToScreen(camera, box.x, box.y)
        // The settled size for the layout, the interpolated one for the
        // scale — see the docblock. Falls back to the box itself when there
        // is no settled answer (and they are the same object outside a
        // transition anyway, which is every frame but a few hundred
        // milliseconds after a toggle), and guards a zero width so the first
        // frame of a reveal cannot divide by it.
        const settled = settledBoxOf(item.index) ?? box
        const grow = settled.w > 0 ? box.w / settled.w : 1
        const transform = `translate3d(${screen.x}px, ${screen.y}px, 0) scale(${camera.k * grow})`
        // Cleared to '' rather than '1' at full opacity so a card that is not
        // fading carries no inline opacity at all — the steady state leaves
        // the element exactly as it was before this feature existed, and a
        // host styling `.klad-overlay-node` opacity itself is not
        // overridden by an inline rule on every frame.
        const alpha = alphaOf(item.index)
        write(element, `${settled.w}px`, `${settled.h}px`, transform, alpha >= 1 ? '' : String(alpha))
        // Which node this element is currently showing. Elements are pooled
        // and change hands as nodes leave the view, so the element cannot be
        // found by node any other way — and something has to be able to: a
        // drag needs the card it picked up in order to clone it, and a test
        // needs to assert that a given node rendered.
        if (element.dataset.kladId !== item.id) element.dataset.kladId = item.id
        callbacks.render(element, item)
      }
      // Idle slots are detached, not merely hidden: a class-based DOM query
      // (as opposed to a visibility check) must see zero overlay nodes once
      // nothing is showing, e.g. after zooming below the overlay LOD
      // threshold. The element objects themselves survive in `pool` — only
      // their DOM attachment is torn down, so a slot coming back into use
      // (the top of the loop above) reattaches the very same node instead of creating
      // a new one.
      if (placed.length < pool.length) {
        const showing = new Set(placed.map((entry) => entry.element))
        for (const element of pool) {
          if (!showing.has(element) && element.parentNode !== null) element.remove()
        }
      }
    },

    destroy(): void {
      for (const element of pool) element.remove()
      pool.length = 0
      elementOf = new Map()
    },
  }
}
