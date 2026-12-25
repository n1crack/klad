import { pan, screenToWorld, zoomAt, type Camera, type ZoomLimits } from '@klad/engine'

export interface InputCallbacks {
  getCamera(): Camera
  setCamera(camera: Camera): void
  /**
   * Called the instant the user touches the chart (pointerdown) or turns the
   * wheel — before any camera math for that gesture runs. Pan, wheel-zoom, and
   * pinch all report their own camera changes through `setCamera`, which is
   * instantaneous; this hook exists separately so a tween the vanilla layer has
   * in flight is cancelled at the moment of contact rather than at the moment
   * the gesture happens to produce its first delta. That is what makes "the
   * user's hand on the canvas wins immediately" true even for a press that
   * turns out to be a tap.
   */
  cancelAnimation(): void
  /**
   * Screen-space point, relative to the chart host element, plus the
   * `pointerdown` event's own `target` — the deepest DOM element actually
   * under the pointer when the gesture started, canvas or an overlay card's
   * own content alike. Passed through (rather than re-derived later, e.g.
   * via `elementFromPoint`) so a caller can tell a tap on a card's own
   * interactive content (a button, a link) apart from a tap on the card's
   * inert body, without this module needing to know anything about what a
   * "toggle button" or an "interactive element" is — that judgement belongs
   * to the caller (see `toggleOnNodeClick` in index.ts).
   */
  onTap(
    screenX: number,
    screenY: number,
    target: EventTarget | null,
    modifiers: { additive: boolean; extend: boolean },
  ): void
  /**
   * Screen-space point, relative to the chart host element. Fired for plain
   * hover motion — not while dragging or pinching, since those already
   * report through `setCamera` and re-running a hit test on every pan frame
   * would be pure waste.
   */
  onMove(screenX: number, screenY: number): void
  /** The pointer has left the chart (canvas and overlay cards alike). */
  onLeave(): void
  /**
   * A press has travelled far enough to be a drag rather than a tap. Return
   * `true` to claim the gesture as something OTHER than a pan — dragging a
   * node to a new parent — and this module will stop moving the camera and
   * route the rest of the gesture to `onDragMove`/`onDragEnd` instead.
   *
   * Decided at the threshold rather than at the press, and that ordering is
   * the whole point: a press on a node is far more often a tap (open it,
   * select it) than the start of a drag, so claiming at `pointerdown` would
   * mean deciding before the viewer has said which they meant. By the time
   * this fires they have moved four pixels, which is the moment their
   * intention becomes readable.
   *
   * `screenX`/`screenY` are host-relative, and are the position of the
   * ORIGINAL press — not where the pointer is now. A drag is about the node
   * you picked up, and after four pixels of travel the pointer may already be
   * over its neighbour.
   *
   * `held` is `true` when the press was held in place instead — see
   * `holdToDrag` — and then this fires from the hold, before any travel.
   *
   * `touch` is `true` for a finger, which hides what is under it.
   */
  onDragStart(
    screenX: number,
    screenY: number,
    target: EventTarget | null,
    held: boolean,
    touch: boolean,
  ): boolean
  /**
   * Whether a press held still for `HOLD_MS` is offered to `onDragStart`.
   * Moving off before then is a pan, as ever.
   */
  holdToDrag(): boolean
  /** Host-relative pointer position during a claimed drag. */
  onDragMove(screenX: number, screenY: number): void
  /** The claimed drag was released here, meaning to do whatever it was
   * carrying. See `onDragCancel` for the other way a drag can finish. */
  onDragEnd(screenX: number, screenY: number): void
  /**
   * The claimed drag ended WITHOUT meaning it — Escape, or a `pointercancel`
   * (the browser taking the gesture for a scroll, a touch turned into a
   * system gesture, the pointer's device going away mid-drag).
   *
   * Separate from `onDragEnd` because the two have opposite consequences: one
   * moves a node, the other must not. `pointercancel` used to route here to
   * `onDragEnd`, which meant a gesture the browser took away from us
   * restructured the tree on its way out. And a viewer who has picked up the
   * wrong node needs a way to put it back down that is not "find somewhere
   * the drop is refused" — which is what Escape is for everywhere else.
   *
   * A caller tears the same state down as for `onDragEnd`, and applies
   * nothing.
   */
  onDragCancel(): void
  /**
   * A single-pointer drag (not a pinch) just ended. `vx`/`vy` are the release
   * velocity in screen px/ms, estimated from a short rolling window of recent
   * samples — see the `VELOCITY_WINDOW_MS` comment below. Not called for a tap,
   * not called when the window's time span is too short to trust, and not
   * called when the gesture never covered enough ground to have been a fling
   * (both below) — the caller (vanilla layer) decides whether to actually
   * start a momentum coast from this.
   */
  onRelease(vx: number, vy: number): void
  /**
   * Offered every wheel turn first, in screen px. `null`: not a scrolling
   * chart, zoom as usual. `true`: the chart scrolled. `false`: it is a
   * scrolling chart but there was nowhere to go — the list is at its end — so
   * the event is left alone and the PAGE scrolls instead, the way a scrolling
   * box hands a wheel on to its parent. Optional; absent means `null`.
   */
  onScrollWheel?(dx: number, dy: number): boolean | null
}

const WHEEL_STEP = 1.0015
const DRAG_THRESHOLD_PX = 4
/** How long a press is held before it picks a node up. Under the ~500ms at
 * which a phone opens its own long-press menu. */
const HOLD_MS = 350
/** How far a press may stray and still count as held: a finger is never as
 * still as the threshold above asks for. */
const HOLD_SLOP_PX = 8

/**
 * Whether the text under `target` can be selected. Nothing in a chart can
 * unless its author says so in CSS, so this is how they say so: a press there
 * is the start of a selection, and not of a pan or a drag.
 */
const isSelectable = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  // A field's text always is, whatever the browser answers for it.
  (target.closest('input, textarea, [contenteditable]') !== null ||
    /^(text|all|contain)$/.test(getComputedStyle(target).getPropertyValue('-webkit-user-select')))

/**
 * Translates pointer, wheel, and pinch gestures into camera changes.
 *
 * Bound on the chart *host* element, not the canvas — the DOM overlay that
 * renders framework node content sits above the canvas as a sibling, with
 * `pointer-events: auto` on its cards so their own content (buttons, links)
 * is interactive. At the zoom levels where the overlay renders, most of the
 * visible surface is cards, not bare canvas: binding to the canvas alone
 * meant a press that started on a card never reached this handler at all, so
 * dragging from a card silently did nothing. The host contains both the
 * canvas and the overlay, so a press anywhere in the chart reaches it.
 *
 * Because pointerdown is never `preventDefault()`-ed here, a card's own
 * interactive content (a toggle button, a link) still receives its own
 * click/focus normally — this only observes the gesture, it doesn't consume it.
 *
 * A press that never travels more than `DRAG_THRESHOLD_PX` is a tap, not a pan —
 * without that distinction every click would also nudge the camera, and clicks
 * on a trackpad always travel a pixel or two.
 *
 * Only the PRIMARY button pans (see `onPointerDown`), so a right-click is left
 * entirely to the browser and to any host-installed context menu.
 *
 * Move and up are bound on `window`, not the host, so a drag that leaves the
 * element still tracks and still ends.
 *
 * On touch, the browser's own scroll/pinch handling would otherwise consume
 * the same gestures this module is claiming — a one-finger drag would scroll
 * the page instead of panning the chart, and a two-finger pinch would zoom the
 * whole document rather than the camera. `touch-action: none` on the host is
 * what hands those gestures to this handler; it is set here, alongside the
 * listeners that need it, and restored on teardown.
 */
export function attachInput(
  host: HTMLElement,
  /**
   * Read as a getter, not captured. The zoom floor moves with the content: a chart
   * wider than the viewport lowers it so Fit can show everything. Snapshotting the
   * limits here would clamp against a stale floor forever after.
   */
  limitsOf: () => ZoomLimits,
  callbacks: InputCallbacks,
): () => void {
  let dragging = false
  /**
   * True once `onDragStart` claimed this gesture. While it is, the camera does
   * not move and every sample goes to the caller instead — a viewer dragging a
   * node to a new parent is not also asking to pan, and doing both at once
   * makes the target move as you reach for it.
   */
  let claimed = false
  let travelled = 0
  /**
   * True once this gesture has actually moved the camera — i.e. it travelled
   * past `DRAG_THRESHOLD_PX` and nobody claimed it as a node drag. Until then
   * a press is still a tap and the camera is left alone entirely; see
   * `onPointerMove`.
   */
  let panning = false
  let lastX = 0
  let lastY = 0
  let downX = 0
  let downY = 0
  // The `pointerdown` event's own `target`, carried through to `onTap` if
  // this gesture turns out to be a tap rather than a drag — see `onTap`'s
  // docblock above for why the caller needs this.
  let downTarget: EventTarget | null = null
  // Read at press rather than at release: a viewer who lets go of ctrl before
  // lifting the finger still meant ctrl-click, and the press is when they
  // decided.
  let downAdditive = false
  let downExtend = false
  /** The press landed on text its author made selectable — see `isSelectable`. */
  let downSelectable = false
  /** Counting down to a hold; `null` once it fired, or the press moved off. */
  let holdTimer: ReturnType<typeof setTimeout> | null = null
  const cancelHold = (): void => {
    if (holdTimer !== null) clearTimeout(holdTimer)
    holdTimer = null
  }
  const activePointers = new Map<number, { x: number; y: number }>()
  let pinchDistance = 0
  let pinchMid = { x: 0, y: 0 }

  // Hover: throttled to at most one hit test per animation frame, and skipped
  // entirely when the pointer hasn't actually moved since the last one — a
  // pointer generates far more 'move' events per second than there are frames,
  // and re-running a quadtree query for an unchanged position is pure waste.
  let hoverPoint: { x: number; y: number } | null = null
  let hoverFrame: number | null = null

  // Kinetic panning: a rolling window of recent (time, x, y) samples taken
  // during an active single-pointer drag, used at release to estimate
  // velocity from the span of the window rather than the single last delta —
  // one jittery final event must not be able to fling the chart on its own.
  const VELOCITY_WINDOW_MS = 100
  // Below this, the window's own time span is too short to trust as a real
  // velocity measurement — e.g. two samples a fraction of a millisecond apart
  // (synchronous event dispatch, or a coarsened clock) would otherwise imply
  // an enormous, meaningless speed. Below the threshold, momentum just isn't
  // started; the drag stops the way it always did.
  const MIN_VELOCITY_SAMPLE_MS = 8
  // ...and below this much straight-line travel across that same window, the
  // release is not a fling and starts no coast at all. The time floor alone
  // cannot tell a fling from a sloppy click, because the two divide out to
  // the same kind of number: a click made by a hand in motion covers ~6px in
  // ~10ms, and 0.6px/ms fed into the coast (`MOMENTUM_TAU_MS` in index.ts)
  // glides the camera ~100px — measured, not estimated — from a gesture the
  // viewer experienced as a click. During a layout transition that carried
  // the node they had just toggled a hundred pixels off its pinned spot, a
  // little further with every click, until the chart left the screen. What
  // actually distinguishes a fling is its SIZE, not its instantaneous speed:
  // by release a flicking finger has covered tens of pixels inside the
  // window, so a floor a few times `DRAG_THRESHOLD_PX` removes the
  // click-jerk coast without costing any deliberate flick. Straight-line
  // displacement rather than `travelled`, which sums absolute per-event
  // deltas and so would count jitter that goes nowhere.
  const MIN_FLING_TRAVEL_PX = 16
  let moveSamples: { t: number; x: number; y: number }[] = []

  const localPoint = (event: { clientX: number; clientY: number }) => {
    const rect = host.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const onPointerDown = (event: PointerEvent): void => {
    // Primary button only. `button` is 0 for a left click, a touch contact and
    // a pen tip alike, so this costs touch nothing — it excludes exactly the
    // secondary/middle/back buttons. Without it, the press that opens the
    // browser's context menu ALSO started a pan, so the chart slid out from
    // under the menu that had just opened over it; the same went for a
    // middle-click, which panned while the browser started its own auto-scroll.
    // Checked before `activePointers` is touched so a right-click can't count
    // toward the two-pointer pinch either.
    if (event.button !== 0) return
    // A previous gesture that never ended. It should not be possible —
    // `pointerup` and `pointercancel` both finish one — but a browser that
    // takes a gesture away without saying so leaves this layer claiming the
    // pointer forever, and then every move pans the camera and nothing works
    // again until the page is reloaded. Ending it here costs one comparison
    // per press and makes that unrecoverable state merely a glitch.
    if (claimed) {
      claimed = false
      dragging = false
      callbacks.onDragCancel()
    }
    cancelHold()
    callbacks.cancelAnimation()
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (activePointers.size === 2) {
      const [a, b] = Array.from(activePointers.values())
      pinchDistance = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      pinchMid = localPoint({ clientX: (a!.x + b!.x) / 2, clientY: (a!.y + b!.y) / 2 })
      dragging = false
      return
    }
    dragging = true
    claimed = false
    travelled = 0
    panning = false
    lastX = event.clientX
    lastY = event.clientY
    downX = event.clientX
    downY = event.clientY
    downTarget = event.target
    downAdditive = event.ctrlKey || event.metaKey
    downExtend = event.shiftKey
    downSelectable = isSelectable(event.target)
    // A finger still pans from selectable text when it moves off at once; held
    // there, it is the phone's own way to start a selection.
    if (callbacks.holdToDrag() || (downSelectable && event.pointerType === 'touch')) {
      holdTimer = setTimeout(() => {
        holdTimer = null
        if (downSelectable) {
          dragging = false
          return
        }
        const from = localPoint({ clientX: downX, clientY: downY })
        if (!callbacks.onDragStart(from.x, from.y, downTarget, true, event.pointerType === 'touch')) return
        claimed = true
        // Counted from here, so a release without moving reads as a tap.
        travelled = 0
      }, HOLD_MS)
    }
    moveSamples = [{ t: performance.now(), x: event.clientX, y: event.clientY }]
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (activePointers.has(event.pointerId)) {
      activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    }

    if (activePointers.size === 2) {
      const [a, b] = Array.from(activePointers.values())
      const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      const mid = localPoint({ clientX: (a!.x + b!.x) / 2, clientY: (a!.y + b!.y) / 2 })
      if (pinchDistance > 0 && distance > 0) {
        // Zoom about where the fingers were, then follow them to where they
        // are: the point between them stays between them, so two fingers pan
        // and zoom at once.
        const zoomed = zoomAt(
          callbacks.getCamera(),
          pinchMid.x,
          pinchMid.y,
          distance / pinchDistance,
          limitsOf(),
        )
        callbacks.setCamera(pan(zoomed, mid.x - pinchMid.x, mid.y - pinchMid.y))
      }
      pinchDistance = distance
      pinchMid = mid
      return
    }

    if (!dragging) return
    const dx = event.clientX - lastX
    const dy = event.clientY - lastY
    lastX = event.clientX
    lastY = event.clientY
    travelled += Math.abs(dx) + Math.abs(dy)

    if (claimed) {
      const point = localPoint(event)
      callbacks.onDragMove(point.x, point.y)
      return
    }
    // Crossing the threshold is the moment the gesture stops being ambiguous,
    // so it is the moment to ask whether someone else wants it. Offered from
    // the PRESS point, not from here — see `onDragStart`.
    //
    // Below it, nothing happens at all: no `onDragStart` offer, and — this is
    // the part that used to be missing — no camera move either. The camera
    // change itself was harmless (a pixel or two, invisible), but reporting it
    // through `setCamera` is how this layer says "the user is panning", and
    // the vanilla layer answers that by dropping the toggle camera anchor (see
    // `cancelCameraAnimation`'s `dropToggleAnchor`). So a plain CLICK during an
    // expand/collapse — a click anywhere, including on the background — killed
    // the anchor holding the toggled node still, and the rest of the
    // transition then played out with nothing pinning it: the whole chart slid
    // by however far it had left to travel, carrying the node the viewer was
    // watching off screen with it. And a real click always travels: a mouse
    // emits a move or two under the finger, a trackpad always does.
    if (travelled <= DRAG_THRESHOLD_PX) return
    if (holdTimer !== null) {
      if (Math.hypot(event.clientX - downX, event.clientY - downY) <= HOLD_SLOP_PX) return
      cancelHold()
    }
    if (downSelectable && event.pointerType !== 'touch') {
      dragging = false
      return
    }
    const from = localPoint({ clientX: downX, clientY: downY })
    if (!panning && callbacks.onDragStart(from.x, from.y, downTarget, false, event.pointerType === 'touch')) {
      claimed = true
      const point = localPoint(event)
      callbacks.onDragMove(point.x, point.y)
      return
    }

    // The first move past the threshold pans from the PRESS point, not from
    // the previous move: the few pixels held back while the gesture was still
    // ambiguous are applied here in one go, so a pan tracks the pointer
    // exactly rather than lagging the threshold behind it forever.
    callbacks.setCamera(
      panning
        ? pan(callbacks.getCamera(), dx, dy)
        : pan(callbacks.getCamera(), event.clientX - downX, event.clientY - downY),
    )
    panning = true

    const now = performance.now()
    moveSamples.push({ t: now, x: event.clientX, y: event.clientY })
    while (moveSamples.length > 1 && now - moveSamples[0]!.t > VELOCITY_WINDOW_MS) {
      moveSamples.shift()
    }
  }

  /**
   * Abandons a claimed drag: the caller hears `onDragCancel` and nothing
   * moves. `false` when there was no claimed drag to abandon, so a key
   * handler can tell whether it consumed the key.
   */
  const cancelClaimedDrag = (): boolean => {
    if (!claimed) return false
    claimed = false
    dragging = false
    callbacks.onDragCancel()
    return true
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    // Only ever consumes Escape, and only while a drag is actually claimed —
    // every other Escape in the page (a dialog the host opened over the
    // chart, the chart's own keyboard grab in a11y.ts) is untouched.
    if (event.key !== 'Escape') return
    if (cancelClaimedDrag()) event.preventDefault()
  }

  /**
   * The browser took the gesture away — see `onDragCancel`. Nothing is
   * applied, and unlike `pointerup` there is no tap and no momentum: a
   * cancelled press was not a click, and a fling the browser interrupted is
   * not one the viewer asked for.
   */
  const onPointerCancel = (event: PointerEvent): void => {
    cancelHold()
    activePointers.delete(event.pointerId)
    if (activePointers.size < 2) pinchDistance = 0
    if (!dragging) return
    dragging = false
    cancelClaimedDrag()
  }

  const onPointerUp = (event: PointerEvent): void => {
    cancelHold()
    activePointers.delete(event.pointerId)
    if (activePointers.size < 2) pinchDistance = 0
    if (!dragging) return
    dragging = false
    // Picked up by a hold and let go where it was: a slow click, and some
    // people's only kind. It puts the node down and counts as the tap it is.
    const putBack = claimed && travelled <= DRAG_THRESHOLD_PX
    if (putBack) {
      claimed = false
      callbacks.onDragCancel()
    }
    if (claimed) {
      claimed = false
      const point = localPoint(event)
      callbacks.onDragEnd(point.x, point.y)
      // No momentum: the gesture moved a node, not the camera, and a chart
      // that coasted afterwards would slide the thing you just placed out of
      // view.
      return
    }
    // `!panning`: a press that strayed a little while a hold was counting down.
    if (!panning) {
      const point = localPoint({ clientX: downX, clientY: downY })
      callbacks.onTap(point.x, point.y, downTarget, { additive: downAdditive, extend: downExtend })
      return
    }
    const first = moveSamples[0]
    const last = moveSamples[moveSamples.length - 1]
    if (first !== undefined && last !== undefined) {
      const dt = last.t - first.t
      // Both floors — see their docblocks above: enough TIME in the window
      // for the division to mean anything, and enough TRAVEL in it for the
      // gesture to have been a fling rather than the few pixels a hand
      // moves during an ordinary click.
      if (
        dt >= MIN_VELOCITY_SAMPLE_MS &&
        Math.hypot(last.x - first.x, last.y - first.y) >= MIN_FLING_TRAVEL_PX
      ) {
        callbacks.onRelease((last.x - first.x) / dt, (last.y - first.y) / dt)
      }
    }
  }

  // A phone opens its menu on a long press, which would take the gesture away
  // from a node that has just been picked up. Any other menu is untouched.
  const onContextMenu = (event: MouseEvent): void => {
    if (claimed) event.preventDefault()
  }

  // Safari starts a selection from a press on text that cannot be selected, and
  // spreads it over whatever the pointer reaches outside the chart.
  const onSelectStart = (event: Event): void => {
    if (dragging && !downSelectable) event.preventDefault()
  }

  // An image or a link is draggable by default, and the browser's own drag
  // would take the pointer away mid-pan. One marked `draggable` is meant.
  const onNativeDrag = (event: DragEvent): void => {
    if (!dragging || downSelectable) return
    if (event.target instanceof Element && event.target.closest('[draggable="true"]') !== null) return
    event.preventDefault()
  }

  const onWheel = (event: WheelEvent): void => {
    // A pinch on a trackpad arrives as ctrl+wheel; a scrolling chart has a
    // fixed zoom, so that is neither a scroll nor a zoom — but it is still
    // ours, or the browser zooms the whole page instead.
    if (!event.ctrlKey && callbacks.onScrollWheel !== undefined) {
      // Lines and pages to pixels, as a scrolling element would read them.
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? host.clientHeight : 1
      const scrolled = callbacks.onScrollWheel(event.deltaX * unit, event.deltaY * unit)
      if (scrolled === false) return
      if (scrolled === true) {
        event.preventDefault()
        callbacks.cancelAnimation()
        return
      }
    }
    event.preventDefault()
    callbacks.cancelAnimation()
    const point = localPoint(event)
    callbacks.setCamera(
      zoomAt(callbacks.getCamera(), point.x, point.y, Math.pow(WHEEL_STEP, -event.deltaY), limitsOf()),
    )
  }

  const onHoverMove = (event: PointerEvent): void => {
    // A drag or a pinch already reports every frame through `setCamera`;
    // hover is for the idle-pointer case only.
    if (dragging || activePointers.size > 0) return
    const point = localPoint(event)
    if (hoverPoint !== null && hoverPoint.x === point.x && hoverPoint.y === point.y) return
    hoverPoint = point
    if (hoverFrame !== null) return
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = null
      if (hoverPoint !== null) callbacks.onMove(hoverPoint.x, hoverPoint.y)
    })
  }

  const onHoverLeave = (): void => {
    hoverPoint = null
    callbacks.onLeave()
  }

  // Saved and restored rather than simply cleared on teardown: the host is the
  // consumer's own element, which may well carry a `touch-action` of its own.
  const previousTouchAction = host.style.touchAction
  const previousUserSelect = host.style.getPropertyValue('-webkit-user-select')
  host.style.touchAction = 'none'
  // A pan that starts on an overlay card would otherwise drag-SELECT that
  // card's text (pointerdown is deliberately never `preventDefault()`-ed here,
  // so the browser's own selection gesture still runs) — a chart left striped
  // with highlighted labels after every pan, and on touch a long-press that
  // pops the selection handles mid-drag. Buttons, links and form controls in a
  // card are unaffected: this suppresses selection, not interaction. A card
  // that sets `user-select: text` on part of itself gets it back there.
  //
  // The prefixed name, because Safari has no other; everywhere else it is the
  // same property.
  host.style.setProperty('-webkit-user-select', 'none')

  host.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerCancel)
  // On `window`, so Escape reaches a drag whatever has focus — a drag is a
  // pointer gesture and the viewer has no reason to have focused the chart.
  window.addEventListener('keydown', onKeyDown)
  host.addEventListener('contextmenu', onContextMenu)
  host.addEventListener('dragstart', onNativeDrag)
  document.addEventListener('selectstart', onSelectStart)
  host.addEventListener('wheel', onWheel, { passive: false })
  host.addEventListener('pointermove', onHoverMove)
  host.addEventListener('pointerleave', onHoverLeave)

  return () => {
    cancelHold()
    host.style.touchAction = previousTouchAction
    host.style.setProperty('-webkit-user-select', previousUserSelect)
    host.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerCancel)
    window.removeEventListener('keydown', onKeyDown)
    host.removeEventListener('contextmenu', onContextMenu)
    host.removeEventListener('dragstart', onNativeDrag)
    document.removeEventListener('selectstart', onSelectStart)
    host.removeEventListener('wheel', onWheel)
    host.removeEventListener('pointermove', onHoverMove)
    host.removeEventListener('pointerleave', onHoverLeave)
    if (hoverFrame !== null) cancelAnimationFrame(hoverFrame)
  }
}

export { screenToWorld }
