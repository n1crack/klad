/// <reference lib="webworker" />
import { createChartEngine, type ChartEngine } from '../engine.js'
import { createCanvas2DRenderer } from '../render/canvas2d.js'
import { createTextMeasurer } from '../text/measure.js'
import type { Renderer, RenderSurface } from '../render/renderer.js'
import type { Theme } from '../render/theme.js'
import type { MainToWorker, WorkerToMain } from './protocol.js'

let engine: ChartEngine | null = null
// Hoisted alongside `engine` (rather than staying a `const` local to the
// `'init'` case) so the `'theme'` case below can reach it — the renderer is
// the only thing a theme change actually touches; `engine` itself never
// reads a theme (see engine.ts — layout and hit-testing are theme-agnostic).
let renderer: Renderer | null = null
// The canvas each frame is lifted off as a bitmap, when the host presents
// frames itself — see `bitmap` below. `null` when this worker's canvas is the
// visible one.
let presentTarget: OffscreenCanvas | null = null

const post = (message: WorkerToMain, transfer: Transferable[] = []): void => {
  ;(self as unknown as { postMessage(m: WorkerToMain, t: Transferable[]): void }).postMessage(
    message,
    transfer,
  )
}

self.onmessage = (event: MessageEvent<MainToWorker>): void => {
  const message = event.data
  try {
    switch (message.t) {
      case 'init': {
        const surface = message.canvas as RenderSurface
        const theme = message.theme as Theme
        renderer = createCanvas2DRenderer(surface, theme, (font) => {
          const probe = new OffscreenCanvas(1, 1).getContext('2d')!
          probe.font = font
          return createTextMeasurer({ measureWidth: (t) => probe.measureText(t).width })
        })
        engine = createChartEngine(renderer)
        engine.setViewport(message.width, message.height, message.dpr)
        presentTarget = message.present ? (message.canvas as OffscreenCanvas) : null
        break
      }
      case 'theme':
        renderer?.setTheme(message.theme as Theme)
        break
      case 'data':
        engine?.setData(
          message.tree,
          message.sizes,
          message.labels,
          message.open,
          message.unloaded,
          message.keep,
          message.hide,
          message.weights,
          message.groupTitles,
        )
        break
      case 'options':
        engine?.setOptions(message.options)
        break
      case 'camera':
        engine?.setCamera(message.camera)
        break
      case 'open':
        engine?.setOpen(message.index, message.open, message.ring)
        break
      case 'resize':
        engine?.setViewport(message.width, message.height, message.dpr)
        break
      case 'highlight':
        engine?.setHighlight(message.ids)
        break
      case 'isolate':
        engine?.setIsolate(message.index)
        break
      case 'filter':
        engine?.setFilter(message.keep)
        break
      case 'edgeFlow':
        engine?.setEdgeFlow(message.flow)
        break
      case 'links':
        engine?.setLinks(message.links, message.style)
        break
      case 'keyboardFocus':
        engine?.setKeyboardFocus(message.index)
        break
      case 'linkFocus':
        engine?.setLinkFocus(message.index)
        break
      case 'overflow':
        engine?.setOverflow(message.hide)
        break
      case 'focus':
        engine?.setFocus(message.index)
        break
      case 'move':
        engine?.animateNextLayout(message.sourceRemap, message.opening)
        break
      case 'selection':
        engine?.setSelection(message.ids)
        break
      case 'drag':
        engine?.setDrag(message.index)
        break
      case 'drop':
        engine?.setDropTarget(message.index, message.mode, message.valid)
        break
      case 'animate':
        engine?.setAnimate(message.enabled)
        break
      case 'ring':
        engine?.flashRing(message.index)
        break
      case 'render':
        // Nothing to apply — a bare "draw now" trigger, and the `now` every
        // message carries is consumed by the render below.
        break
    }

    if (engine === null) return

    // Anything that changes WHICH nodes exist or where they are owes the main
    // thread the layout, or it keeps drawing its overlay, fitting its camera
    // and painting its minimap from boxes that no longer describe the chart.
    // Missing `isolate` off this list showed as an isolated branch drawn as
    // bare connectors: the camera had fitted the old whole-tree bounds, which
    // put the zoom below the tier where nodes are drawn at all. Paid with the
    // next draw, which is when the relayout actually runs.
    if (
      message.t === 'data' ||
      message.t === 'options' ||
      message.t === 'open' ||
      message.t === 'isolate' ||
      message.t === 'filter' ||
      message.t === 'overflow' ||
      message.t === 'focus'
    ) {
      layoutOwed = true
    }

    // Only a `render` draws; every other message only changes state.
    //
    // The main thread follows each change with a `render` in its next
    // animation frame, and places its DOM cards from THAT frame's answer. A
    // draw here as well put a picture on screen the cards never saw. On a
    // pan it was a second full frame per pointer move, which backed the queue
    // up until the connectors trailed the cards; mid-transition it was a
    // frame at this message's own clock — a hover's highlight, say — drawn
    // further into an expand than the cards had been placed, so the boxes
    // under the growing cards showed round them. The fallback only covers a
    // change no `render` follows.
    if (message.t !== 'render') {
      // A change of layout still RUNS at its own message's clock, just
      // without being shown: the relayout, and with it the start of the
      // expand/collapse transition, happens when the engine next renders.
      // Left to the following `render` it started a frame after the click
      // while the main thread anchors the camera from the click itself, and a
      // node held still under the pointer ended a few pixels off. Drawn into
      // the offscreen canvas and never transferred, so nothing reaches the
      // screen the cards have not seen.
      if (layoutOwed && message.t === 'open' && presentTarget !== null) engine.render(message.now)
      lastStateNow = message.now
      lastStateAt = performance.now()
      if (fallback === null) fallback = setTimeout(() => draw(fallbackNow(), false), FALLBACK_MS)
      return
    }
    draw(message.now, true)
  } catch (error) {
    post({ t: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}

/** How long a state change waits for the main thread's own `render` before drawing anyway. */
const FALLBACK_MS = 50
let fallback: ReturnType<typeof setTimeout> | null = null
let layoutOwed = false
let lastStateNow = 0
let lastStateAt = 0

/**
 * A clock for the fallback draw, which has no message of its own to read one
 * from: the last state message's main-thread time, moved on by however long
 * this worker has waited since. Only a DIFFERENCE of this worker's clock is
 * used, never its origin — see `MainToWorker` in protocol.ts.
 */
const fallbackNow = (): number => lastStateNow + (performance.now() - lastStateAt)

/**
 * One frame: draw, then report it — the layout first, if a change owed it,
 * so the main thread has the new boxes by the time it reads this frame.
 * `forRender` says whether the frame answers a `render` the main thread is
 * waiting on; the host counts only those.
 */
function draw(now: number, forRender: boolean): void {
  if (fallback !== null) {
    clearTimeout(fallback)
    fallback = null
  }
  if (engine === null) return
  try {
    // Always against the MAIN THREAD's clock — see `fallbackNow`.
    const drawn = engine.render(now)

    if (layoutOwed) {
      layoutOwed = false
      const boxes = engine.boxes.slice()
      const map = engine.visibleToSource.slice()
      // Sunburst only. The main thread runs its OWN hit-test and cannot call
      // this engine's, so without the sectors it would fall back to the
      // bounding-box quadtree — which near the centre of a wheel returns
      // whichever overlapping box it finds first, not the sector under the
      // pointer. See `WorkerToMain`'s `layout` case.
      const engineSectors = engine.sectors
      const sectors = engineSectors === null ? null : engineSectors.slice()
      const transferLayout: Transferable[] = [boxes.buffer, map.buffer]
      if (sectors !== null) transferLayout.push(sectors.buffer)
      post({ t: 'layout', boxes, bounds: engine.bounds, visibleToSource: map, sectors }, transferLayout)
    }

    // `null` while idle (see `ChartEngine.lastDrawnBoxes`'s docblock) — so a
    // steady-state frame (the common case) transfers nothing beyond `drawn`
    // itself, exactly like before this feature existed. Transferred, not
    // cloned, when present: bounded by `drawn.length`, never total node
    // count, so this never re-introduces the O(total nodes) per-frame cost
    // the 50k budget forbids.
    const lastDrawnBoxes = engine.lastDrawnBoxes
    // Same reasoning again for the reveal alpha, and `null` on strictly more
    // frames than `lastDrawnBoxes` is (only an expand with something actually
    // fading on screen produces one), so the common case is untouched.
    const lastDrawnAlpha = engine.lastDrawnAlpha
    // Same reasoning again for the nodes leaving — `null` on all but the tail
    // of a collapse or a swap, and bounded by how many are actually going.
    const ghostSource = engine.lastGhostSource
    const ghostBoxes = engine.lastGhostBoxes
    const ghostAlpha = engine.lastGhostAlpha
    // And the group titles stuck over HTML cards: `null` on nearly every
    // frame, a few numbers per stuck title otherwise.
    const stuckGroupTitles = engine.lastStuckGroupTitles
    // Handed to the host to put on screen, instead of this canvas showing
    // itself. A worker's own canvas reaches the screen whenever the worker
    // finishes its task; the cards over it change only once the main thread
    // has read this frame, a frame later — so mid-expand the boxes drawn
    // under the cards were one frame further into the growth than the cards
    // themselves, and showed round them. Presented by the host in the same
    // task as it places the cards, the two cannot be apart.
    const bitmap = presentTarget === null ? null : presentTarget.transferToImageBitmap()
    const transfer: Transferable[] = [drawn.buffer]
    if (bitmap !== null) transfer.push(bitmap)
    if (lastDrawnBoxes !== null) transfer.push(lastDrawnBoxes.buffer)
    if (lastDrawnAlpha !== null) transfer.push(lastDrawnAlpha.buffer)
    if (ghostSource !== null) transfer.push(ghostSource.buffer)
    if (ghostBoxes !== null) transfer.push(ghostBoxes.buffer)
    if (ghostAlpha !== null) transfer.push(ghostAlpha.buffer)
    if (stuckGroupTitles !== null) transfer.push(stuckGroupTitles.buffer)
    post(
      {
        t: 'frame',
        forRender,
        bitmap,
        visible: drawn,
        transitioning: engine.transitioning,
        transitionStartedAt: engine.transitionStartedAt,
        ringActive: engine.ringActive,
        lastDrawnBoxes,
        lastDrawnAlpha,
        ghostSource,
        ghostBoxes,
        ghostAlpha,
        stuckGroupTitles,
      },
      transfer,
    )
  } catch (error) {
    post({ t: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
