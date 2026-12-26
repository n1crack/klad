import { createChartEngine, type ChartEngine, type LinkStyle } from '../engine.js'
import { createCanvas2DRenderer } from '../render/canvas2d.js'
import { createTextMeasurer } from '../text/measure.js'
import { buildQuadTree, type QuadTree } from '../spatial/quadtree.js'
import { hitTestSector } from '../layout/sunburst.js'
import type { DropMode } from '../drag/drop-target.js'
import type { Renderer, RenderSurface } from '../render/renderer.js'
import type { Theme } from '../render/theme.js'
import type { Camera } from '../viewport.js'
import type { Bounds } from '../types.js'
import type { GroupHead } from '../layout/groups.js'
import { applyMessage } from './apply.js'
import type { EngineOptions, MainToWorker, MainToWorkerMessage, WireTree, WorkerToMain } from './protocol.js'

export interface ChartHost {
  /** `unloaded` marks nodes whose children the host has not fetched yet — see
   * `ChartEngine.setData`. Omit for a host that loads nothing on demand. */
  setData(
    tree: WireTree,
    sizes: Float64Array,
    labels: string[],
    open: Uint8Array,
    unloaded?: Uint8Array | null,
    keep?: Uint8Array | null,
    hide?: Uint8Array | null,
    /** Per-node weights for the layouts that divide a fixed extent between
     * siblings — see `ChartEngine.setData`. */
    weights?: Float64Array | null,
    /** Per-node group titles — see `ChartEngine.setData`. */
    groupTitles?: (GroupHead | null)[] | null,
  ): void
  setOptions(partial: Partial<EngineOptions>): void
  /** See `ChartEngine.setOpen`'s docblock — `ring` defaults to `true` here too. */
  setOpen(index: number, open: boolean, ring?: boolean): void
  /** Arms the confirmation ring on `index` without a toggle — see
   * `ChartEngine.flashRing`. */
  flashRing(index: number): void
  setCamera(camera: Camera): void
  setViewport(width: number, height: number, dpr: number): void
  setHighlight(ids: Uint32Array | null): void
  /** The nodes drawn faded — see `ChartEngine.setDim`. */
  setDim(ids: Uint32Array | null): void
  setIsolate(index: number): void
  /** Reduces the visible tree to the nodes in `keep` — see
   * `ChartEngine.setFilter`. */
  setFilter(keep: Uint8Array | null): void
  /** Which connectors flow, SOURCE-indexed by the child — see
   * `ChartEngine.setEdgeFlow`. */
  setEdgeFlow(flow: Uint8Array | null): void
  /** Extra links — see `ChartEngine.setLinks`. */
  setLinks(links: Int32Array | null, style?: LinkStyle | null): void
  /** See `ChartEngine.setLinkFocus`. */
  setLinkFocus(sourceIndex: number): void
  /** See `ChartEngine.setKeyboardFocus`. */
  setKeyboardFocus(sourceIndex: number): void
  /** Removes the nodes a capped level pushed out of view — see
   * `ChartEngine.setOverflow`. */
  setOverflow(hide: Uint8Array | null): void
  /** Centres a sunburst on one node, with the drill-down animation — see
   * `ChartEngine.setFocus`. `-1` for the default centre. */
  /** The next relayout is a move, not a load — see
   * `ChartEngine.animateNextLayout`. */
  animateNextLayout(sourceRemap: Int32Array | null, opening?: boolean): void
  setFocus(index: number): void
  setSelection(ids: Uint32Array | null): void
  setDrag(index: number): void
  /** The drop preview — see `ChartEngine.setDropTarget`. Paint-only, so it
   * never needs a reply. */
  setDropTarget(index: number, mode: DropMode, valid: boolean): void
  setAnimate(enabled: boolean): void
  /**
   * Paint-only theme swap, effective from the next `render()` on either path
   * — see `Renderer.setTheme`'s docblock for why this never touches layout
   * or hit-testing. Takes an already-resolved `Theme`, not a partial: the
   * caller (`KladApi.setTheme` in packages/core) owns merging a
   * caller-supplied partial over the current theme and re-resolving it, so
   * this layer only ever forwards a complete, ready-to-paint theme.
   */
  setTheme(theme: Theme): void
  render(now?: number): Promise<Uint32Array>
  hitTest(worldX: number, worldY: number): Promise<number>
  destroy(): void
  readonly usingWorker: boolean
  /** Layout output in the pruned index space. Same values on both paths. */
  readonly boxes: Float64Array
  readonly bounds: Bounds
  /** Pruned index -> source index. */
  readonly visibleToSource: Int32Array
  /** True while an expand/collapse transition is still in progress, on
   * either path — a caller drives its own frame loop off this rather than
   * guessing how long to keep animating. */
  readonly transitioning: boolean
  /** True while the one-shot toggle ring is still fading, on either path —
   * see `ChartEngine.ringActive`'s docblock. A caller must keep scheduling
   * frames while EITHER this or `transitioning` is true, since the ring
   * outlives the layout transition by design. */
  readonly ringActive: boolean
  /**
   * Mirrors `ChartEngine.lastDrawnBoxes` on either path: interpolated boxes
   * for exactly the source indices in the `Uint32Array` `render()` most
   * recently resolved with, in the same order — `null` whenever no
   * transition is running. A caller (the DOM overlay, the camera anchor)
   * that wants "where this node visually IS this frame" rather than "where
   * it will end up" reads this instead of `boxes`, falling back to
   * `boxes`/`visibleToSource` when it's `null`. In worker mode this is
   * populated from each `frame` message's own `lastDrawnBoxes` field —
   * bounded by the drawn/visible count, never total node count.
   */
  readonly lastDrawnBoxes: Float64Array | null
  /**
   * Mirrors `ChartEngine.lastDrawnAlpha` on either path: the reveal alpha for
   * exactly those same source indices, in the same order — `null` whenever
   * nothing on screen is fading. A caller drawing its own DOM layer over the
   * canvas reads this so its elements honour the same fade the canvas just
   * painted with; `null` means "everything drawn is fully opaque". In worker
   * mode this comes from each `frame` message's own field of the same name.
   */
  readonly lastDrawnAlpha: Float32Array | null
  /** Mirrors `ChartEngine.lastStuckGroupTitles` on either path. In worker
   * mode it comes from each `frame` message's `stuckGroupTitles`. */
  readonly lastStuckGroupTitles: Float64Array | null
  /** Mirrors `ChartEngine.lastGhostSource` and its two companions on either
   * path — the nodes leaving this frame, so a DOM overlay can fade their
   * cards rather than dropping them. */
  readonly lastGhostSource: Uint32Array | null
  readonly lastGhostBoxes: Float64Array | null
  readonly lastGhostAlpha: Float32Array | null
  /**
   * Mirrors `ChartEngine.transitionStartedAt` on either path — the origin the
   * running transition's curve is measured from, `null` when none is running.
   * A caller animating alongside the transition must measure from this, not
   * from its own frame clock: the two paths start the transition at different
   * instants (in-process on the first frame after the toggle, in worker mode
   * as soon as the `open` message is dequeued).
   */
  readonly transitionStartedAt: number | null
}

/** Written out as one expression because bundlers look for exactly this shape
 * to find the worker and rewrite its URL. */
const startWorker = (): Worker =>
  new Worker(new URL('./chart.worker.js', import.meta.url), { type: 'module' })

/** One for the page, kept: every chart's worker starts from the same script. */
let crossOriginStarter: string | null = null

/**
 * Starts the worker, also when its script is on another origin than the page:
 * a dev server beside an app server, assets on a CDN.
 *
 * A browser refuses to start a worker from another origin, but a worker of the
 * page's own may import from one, given the CORS headers a cross-origin module
 * script already needed to get here. So the worker is then a one-line script
 * that imports the real one.
 */
function openWorker(): Worker {
  try {
    return startWorker()
  } catch (error) {
    if (crossOriginStarter === null) {
      // Only the bundler knows the script's final URL, and it writes it into
      // the expression in `startWorker` and nowhere else. Asking for the URL a
      // second time would make bundlers emit the script twice, the second copy
      // without its imports, so the expression is run against a stand-in that
      // notes what it is given. Nothing else runs before it is put back.
      const Native = globalThis.Worker
      let script = ''
      globalThis.Worker = function (url: string | URL) {
        script = String(url)
      } as unknown as typeof Worker
      try {
        startWorker()
      } finally {
        globalThis.Worker = Native
      }
      const url = new URL(script, location.href)
      // Refused for some other reason, which importing it would not get round.
      if (url.origin === location.origin) throw error
      crossOriginStarter = URL.createObjectURL(
        new Blob([`import ${JSON.stringify(url.href)}`], { type: 'text/javascript' }),
      )
    }
    return new Worker(crossOriginStarter, { type: 'module' })
  }
}

/**
 * Hides whether drawing happens in a worker or in-process.
 *
 * Worker mode transfers control of the canvas, so the worker paints directly to
 * the screen and no bitmap crosses the boundary. Hit-testing deliberately does
 * NOT go through the worker: the host keeps its own quadtree, rebuilt from each
 * `layout` message, so a pointer move never waits on a round trip.
 *
 * Anything that prevents a worker — a CSP that blocks worker scripts, a script
 * that does not load, an old engine, or a canvas whose context was already
 * taken — degrades to in-process with a warning rather than failing. Some of
 * those are only known once the worker has been created and sent to, so what it
 * was sent is kept until it first answers — see `replay`.
 */
export function createChartHost(canvas: HTMLCanvasElement, theme: Theme, preferWorker: boolean): ChartHost {
  let worker: Worker | null = null
  let engine: ChartEngine | null = null
  // In-process only (`worker === null`) — the only thing a theme change
  // actually touches; hoisted out of the `if (worker === null)` block below
  // so `setTheme` can reach it without `engine` needing to know about theme
  // at all (it doesn't — see engine.ts).
  let renderer: Renderer | null = null

  // Main-thread mirror used for hit-testing in worker mode, and for the overlay
  // on both paths.
  let quad: QuadTree | null = null
  /**
   * Mirror of the worker engine's sunburst geometry, `null` for every other
   * layout. Only `hitTest` reads it, and only in worker mode — in-process the
   * engine answers directly. Without it a click on a wheel would resolve
   * against `quad`, whose sector bounding boxes overlap near the centre.
   */
  let sectors: Float64Array | null = null
  let visibleToSource: Int32Array = new Int32Array(0)
  let boxes: Float64Array = new Float64Array(0)
  let bounds: Bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 }

  // The worker posts exactly one `frame` message per `MainToWorker` message it
  // receives (see chart.worker.ts), strictly in send order. `render()` needs
  // the frame produced by ITS OWN message, not merely "whichever frame arrives
  // next" — every other host method also posts a message (and so also
  // provokes a frame reply) without anyone awaiting it, so an unrelated reply
  // can still be in flight when `render()` is called. Counting sends and
  // matching that count against arrivals — rather than a single "next frame"
  // slot — is what keeps `render()` correct regardless of that race.
  // Puts the worker's frames on screen when it hands them back as bitmaps.
  let presenter: ImageBitmapRenderingContext | null = null
  /** What the worker has been sent, until it answers for the first time. A
   * worker that never starts leaves these to be applied here instead. */
  let replay: MainToWorker[] | null = []
  let sentCount = 0
  let framesReceived = 0
  /**
   * Every `render()` still waiting for its own frame, not just the newest.
   *
   * It used to be a single slot, and a second `render()` arriving before the
   * first had answered resolved the older one on the spot with an EMPTY
   * `visible` array — "nothing is drawn" — purely to avoid orphaning its
   * promise. That is a lie, and the caller believes it: the vanilla layer
   * rebuilds its drawn-geometry mirror from exactly this array, so for that
   * frame it thinks no node is on screen anywhere, and every question that
   * mirror answers falls back to the SETTLED layout instead. A click landing
   * in that window pins the camera on where a node will END UP rather than
   * where it is — which, mid-transition, is off screen. Two renders in flight
   * is not rare either: the frame loop awaits this promise, so any frame the
   * worker is slow to answer lets the next `requestAnimationFrame` start
   * another one, which is what a burst of rapid clicks produces.
   *
   * Waiting is the honest answer instead. Both callers get the next real
   * frame; the older one is simply told about it a frame late, which is what
   * it already was.
   */
  let pendingFrames: { target: number; resolve: (drawn: Uint32Array) => void }[] = []
  // Mirrors the in-process `engine.transitioning` for worker mode, updated
  // from each `frame` message's `transitioning` flag.
  let workerTransitioning = false
  // Same mirroring, for `engine.transitionStartedAt`.
  let workerTransitionStartedAt: number | null = null
  // Same mirroring, for `engine.ringActive` — see its docblock for why this
  // has to be tracked separately from `workerTransitioning` rather than
  // folded into it.
  let workerRingActive = false
  // Mirrors `engine.lastDrawnBoxes` for worker mode, updated from each
  // `frame` message's own field of the same name.
  let workerLastDrawnBoxes: Float64Array | null = null
  // Same mirroring for the ghosts.
  let workerGhostSource: Uint32Array | null = null
  let workerGhostBoxes: Float64Array | null = null
  let workerGhostAlpha: Float32Array | null = null
  // Same mirroring for `engine.lastDrawnAlpha`.
  let workerLastDrawnAlpha: Float32Array | null = null
  // And for `engine.lastStuckGroupTitles`.
  let workerStuckGroupTitles: Float64Array | null = null

  /**
   * Stamps every message with the main thread's clock — see `MainToWorker`'s
   * docblock in protocol.ts: the worker renders after each message and must
   * render against THIS clock, never one of its own. `now` defaults to "right
   * now" for the state-changing messages, which have no frame time of their
   * own; only `render()` passes its caller's `requestAnimationFrame`
   * timestamp explicitly.
   */
  const post = (
    message: MainToWorkerMessage,
    transfer: Transferable[] = [],
    now: number = performance.now(),
  ): void => {
    if (worker === null) return
    // Only a `render` is answered with a frame the caller waits on — see
    // chart.worker.ts — so only a `render` is counted as owing one.
    if (message.t === 'render') sentCount++
    const stamped = { ...message, now }
    replay?.push(stamped)
    worker.postMessage(stamped, transfer)
  }

  /** Puts a frame drawn on another canvas on screen. */
  const present = (bitmap: ImageBitmap): void => {
    // The element's own backing size has to be the picture's, or the
    // browser resamples every frame into it — it starts at the
    // default 300×150, so a 1px connector came out as a smeared pair
    // of lines. Set here, from the bitmap, rather than on resize: a
    // resize reaches the worker a frame before its first picture at
    // the new size, and the two must change in the same task.
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height
    presenter?.transferFromImageBitmap(bitmap)
  }

  // Set only when drawing in-process on a canvas that already belongs to
  // `presenter`, and so has no 2D context to give.
  let offscreenSurface: OffscreenCanvas | null = null

  const startInProcess = (): ChartEngine => {
    offscreenSurface =
      presenter === null ? null : new OffscreenCanvas(Math.max(1, canvas.width), Math.max(1, canvas.height))
    const surface = (offscreenSurface ?? canvas) as unknown as RenderSurface
    renderer = createCanvas2DRenderer(surface, theme, (font) => {
      const probe = document.createElement('canvas').getContext('2d')
      if (probe === null) throw new Error('Klad: 2D canvas context unavailable')
      probe.font = font
      return createTextMeasurer({ measureWidth: (t) => probe.measureText(t).width })
    })
    const started = createChartEngine(renderer)
    // Main-thread path: cap zoomed-out (block-tier) drawing to one node/edge per
    // ~2 device-px cell, so a huge tree stays smooth without a worker. The
    // worker's own engine (chart.worker.ts) never sets this, so the
    // worker/desktop path is unchanged. See render/decimate.ts and
    // EngineOptions.blockDecimation.
    started.setOptions({ blockDecimation: 2 })
    return started
  }

  const renderInProcess = (on: ChartEngine, now?: number): Uint32Array => {
    const drawn = on.render(now)
    // A box with no size has no picture to take.
    if (offscreenSurface !== null && offscreenSurface.width > 0 && offscreenSurface.height > 0) {
      present(offscreenSurface.transferToImageBitmap())
    }
    return drawn
  }

  /** The worker never started: picks up here with everything it was sent. */
  const takeOver = (messages: MainToWorker[]): void => {
    worker?.terminate()
    worker = null
    replay = null
    let drawn: Uint32Array = new Uint32Array(0)
    if (presenter === null) {
      // The canvas itself went to the worker and cannot be had back. Only
      // where frames cannot be handed over as bitmaps — see `canPresent`.
      console.error('Klad: the worker did not start, and its canvas cannot be drawn on from here.')
    } else {
      engine = startInProcess()
      for (const message of messages) {
        if (message.t === 'theme') renderer?.setTheme(message.theme as Theme)
        else if (message.t === 'render') drawn = renderInProcess(engine, message.now)
        else applyMessage(engine, message)
      }
    }
    const waiting = pendingFrames
    pendingFrames = []
    for (const each of waiting) each.resolve(drawn)
  }

  if (preferWorker) {
    try {
      // Before the canvas is touched: a canvas that has given out one kind of
      // context has no other, so a worker refused after that left nothing to
      // draw on here either.
      const started = openWorker()
      worker = started
      // Frames come back as bitmaps and are put on screen HERE, in the same
      // task the caller places its DOM cards from them — see `bitmap` in
      // chart.worker.ts for why the worker's canvas must not show itself.
      // Where the platform cannot hand a bitmap over, the worker's canvas is
      // the visible one, as before.
      const canPresent =
        typeof OffscreenCanvas === 'function' &&
        typeof OffscreenCanvas.prototype.transferToImageBitmap === 'function'
      presenter = canPresent ? canvas.getContext('bitmaprenderer') : null
      const offscreen =
        presenter !== null
          ? new OffscreenCanvas(Math.max(1, canvas.width), Math.max(1, canvas.height))
          : canvas.transferControlToOffscreen()
      started.onerror = (event) => {
        // One that has answered is running; an error in it is reported by the
        // browser and by its own `error` message.
        if (worker !== started || replay === null) return
        console.warn('Klad: worker did not start, rendering on the main thread.', event.message ?? '')
        takeOver(replay)
      }
      started.onmessage = (event: MessageEvent<WorkerToMain>) => {
        replay = null
        const message = event.data
        if (message.t === 'frame') {
          // First, so the picture and whatever the caller does with this frame
          // (it resumes as soon as this handler returns, before the browser
          // paints) reach the screen together.
          if (message.bitmap !== null && presenter !== null) {
            present(message.bitmap as ImageBitmap)
          }
          if (message.forRender) framesReceived++
          // Live state, read for scheduling decisions rather than paired with
          // any particular set of boxes: always the newest.
          workerTransitioning = message.transitioning
          workerTransitionStartedAt = message.transitionStartedAt
          workerRingActive = message.ringActive
          const arrived =
            !message.forRender || pendingFrames.length === 0
              ? []
              : pendingFrames.filter((each) => framesReceived >= each.target)
          // The DRAWN GEOMETRY is published only with the frame a caller is
          // actually handed, and never on its own.
          //
          // The worker can also send a frame nobody asked for (its fallback
          // draw, see chart.worker.ts), so between two renders this layer can
          // see frames the caller has not been given.
          // Refreshing the mirror on each of them left `lastDrawnBoxes` from
          // a NEWER frame than the `visible` array the caller was holding,
          // and the vanilla layer pairs those two positionally to build its
          // source -> box map. Mid-transition, when a collapse has just
          // changed which nodes are drawn, that pairing silently handed a
          // child its PARENT's box: the card was drawn full-size at the
          // parent's own top-left corner and then flew down to its place —
          // the owner's "when I click fast it starts from above the mouse,
          // almost at the top border". Measured at 237 frames out of a dozen
          // fast toggles. Publishing in lockstep with `resolve` below is what
          // keeps the pair describing one frame.
          if (arrived.length > 0) {
            workerLastDrawnBoxes = message.lastDrawnBoxes
            workerLastDrawnAlpha = message.lastDrawnAlpha
            workerGhostSource = message.ghostSource
            workerGhostBoxes = message.ghostBoxes
            workerGhostAlpha = message.ghostAlpha
            workerStuckGroupTitles = message.stuckGroupTitles
            // Usually one, more only when renders piled up (see
            // `pendingFrames`). They all get THIS frame's answer.
            pendingFrames = pendingFrames.filter((each) => framesReceived < each.target)
            for (const each of arrived) each.resolve(message.visible)
          }
        } else if (message.t === 'layout') {
          visibleToSource = message.visibleToSource
          boxes = message.boxes
          bounds = message.bounds
          sectors = message.sectors
          quad = buildQuadTree(message.boxes, message.bounds)
        } else if (message.t === 'error') {
          console.error(`Klad worker: ${message.message}`)
          // A frame was asked for and will never come: the worker threw before
          // it could draw one. Whoever is awaiting it has to be let go, or the
          // chart stops for good — the frame loop only asks for its NEXT frame
          // after this promise settles, so one unresolved await is not a
          // dropped frame, it is the end of the animation loop. An empty
          // `visible` is the honest answer: nothing was drawn.
          if (pendingFrames.length > 0) {
            const waiting = pendingFrames
            pendingFrames = []
            for (const each of waiting) each.resolve(new Uint32Array(0))
          }
        }
      }
      post(
        {
          t: 'init',
          canvas: offscreen,
          dpr: 1,
          width: canvas.width,
          height: canvas.height,
          theme,
          present: presenter !== null,
        },
        [offscreen as unknown as Transferable],
      )
    } catch (error) {
      console.warn('Klad: worker unavailable, rendering on the main thread.', error)
      worker?.terminate()
      worker = null
    }
  }

  if (worker === null) engine = startInProcess()

  return {
    get usingWorker() {
      return worker !== null
    },

    setData(
      tree,
      sizes,
      labels,
      open,
      unloaded = null,
      keep = null,
      hide = null,
      weights = null,
      groupTitles = null,
    ) {
      engine?.setData(tree, sizes, labels, open, unloaded, keep, hide, weights, groupTitles)
      post({ t: 'data', tree, sizes, labels, open, unloaded, keep, hide, weights, groupTitles })
    },
    setOptions(partial) {
      engine?.setOptions(partial)
      post({ t: 'options', options: partial })
    },
    setOpen(index, open, ring = true) {
      engine?.setOpen(index, open, ring)
      post({ t: 'open', index, open, ring })
    },
    flashRing(index) {
      engine?.flashRing(index)
      post({ t: 'ring', index })
    },
    setCamera(camera) {
      engine?.setCamera(camera)
      post({ t: 'camera', camera })
    },
    setViewport(width, height, dpr) {
      engine?.setViewport(width, height, dpr)
      post({ t: 'resize', width, height, dpr })
    },
    setIsolate(index) {
      engine?.setIsolate(index)
      post({ t: 'isolate', index })
    },
    setFilter(keep) {
      engine?.setFilter(keep)
      post({ t: 'filter', keep })
    },
    setEdgeFlow(flow) {
      engine?.setEdgeFlow(flow)
      post({ t: 'edgeFlow', flow })
    },
    setLinks(links, style = null) {
      engine?.setLinks(links, style)
      post({ t: 'links', links, style })
    },
    setKeyboardFocus(sourceIndex) {
      engine?.setKeyboardFocus(sourceIndex)
      post({ t: 'keyboardFocus', index: sourceIndex })
    },
    setLinkFocus(sourceIndex) {
      engine?.setLinkFocus(sourceIndex)
      post({ t: 'linkFocus', index: sourceIndex })
    },
    setOverflow(hide) {
      engine?.setOverflow(hide)
      post({ t: 'overflow', hide })
    },
    setFocus(index) {
      engine?.setFocus(index)
      post({ t: 'focus', index })
    },
    animateNextLayout(sourceRemap, opening = true) {
      engine?.animateNextLayout(sourceRemap, opening)
      // Transferred rather than cloned, and a fresh copy per path: the
      // in-process engine above holds onto the caller's array, so handing the
      // same buffer to the worker would detach it out from under it.
      const copy = sourceRemap === null ? null : sourceRemap.slice()
      // Not while it may still be replayed: a transferred buffer is gone from here.
      post({ t: 'move', sourceRemap: copy, opening }, copy === null || replay !== null ? [] : [copy.buffer])
    },
    setHighlight(ids) {
      engine?.setHighlight(ids)
      post({ t: 'highlight', ids })
    },
    setDim(ids) {
      engine?.setDim(ids)
      post({ t: 'dim', ids })
    },
    setSelection(ids) {
      engine?.setSelection(ids)
      post({ t: 'selection', ids })
    },
    setDrag(index) {
      engine?.setDrag(index)
      post({ t: 'drag', index })
    },
    setDropTarget(index, mode, valid) {
      engine?.setDropTarget(index, mode, valid)
      post({ t: 'drop', index, mode, valid })
    },
    setAnimate(enabled) {
      engine?.setAnimate(enabled)
      post({ t: 'animate', enabled })
    },
    setTheme(next) {
      renderer?.setTheme(next)
      post({ t: 'theme', theme: next })
    },

    render(now) {
      // Both paths thread `now` through, same caller-drives-time contract as
      // `ChartEngine.render`: in-process straight into the engine, in worker
      // mode as the `render` message's clock stamp (see `post` above). The
      // worker used to be sent a re-issued `camera` message purely as a
      // "please draw" trigger and left to read its own clock — see
      // `MainToWorker` in protocol.ts for why that was wrong outright, not
      // merely imprecise.
      if (engine !== null) return Promise.resolve(renderInProcess(engine, now))
      return new Promise<Uint32Array>((resolve) => {
        // Queued, not replaced: an older render still waiting keeps waiting
        // and is answered by the next real frame alongside this one. See
        // `pendingFrames` for what resolving it early with "nothing is drawn"
        // did to the caller.
        pendingFrames.push({ target: sentCount + 1, resolve })
        post({ t: 'render' }, [], now)
      })
    },

    hitTest(worldX, worldY) {
      if (engine !== null) return Promise.resolve(engine.hitTest(worldX, worldY))
      // Worker mode runs its own hit-test here rather than asking the worker,
      // to keep a pointer move off the message queue. That means this branch
      // has to make the SAME decision the engine's `hitTest` makes, including
      // the polar one: a sunburst's bounding boxes overlap near the centre, so
      // resolving a click there against the quadtree returns whichever box the
      // tree happens to reach first. Both sides call `hitTestSector`, which is
      // why it lives in `layout/sunburst.ts` and not inside the engine.
      if (sectors !== null) {
        const pruned = hitTestSector(sectors, visibleToSource.length, worldX, worldY)
        return Promise.resolve(pruned === -1 ? -1 : (visibleToSource[pruned] ?? -1))
      }
      if (quad === null) return Promise.resolve(-1)
      const pruned = quad.hitTest(worldX, worldY)
      return Promise.resolve(pruned === -1 ? -1 : (visibleToSource[pruned] ?? -1))
    },

    destroy() {
      worker?.terminate()
      worker = null
      engine = null
      renderer = null
      quad = null
      // Let go of anything still waiting: the worker is gone, so its frame is
      // never coming, and an unsettled promise here would hang the caller's
      // frame loop for good.
      const waiting = pendingFrames
      pendingFrames = []
      for (const each of waiting) each.resolve(new Uint32Array(0))
    },

    get boxes() {
      return engine !== null ? engine.boxes : boxes
    },
    get bounds() {
      return engine !== null ? engine.bounds : bounds
    },
    get visibleToSource() {
      return engine !== null ? engine.visibleToSource : visibleToSource
    },
    get transitioning() {
      return engine !== null ? engine.transitioning : workerTransitioning
    },
    get ringActive() {
      return engine !== null ? engine.ringActive : workerRingActive
    },
    get transitionStartedAt() {
      return engine !== null ? engine.transitionStartedAt : workerTransitionStartedAt
    },
    get lastDrawnAlpha() {
      return engine !== null ? engine.lastDrawnAlpha : workerLastDrawnAlpha
    },
    get lastStuckGroupTitles() {
      return engine !== null ? engine.lastStuckGroupTitles : workerStuckGroupTitles
    },
    get lastGhostSource() {
      return engine !== null ? engine.lastGhostSource : workerGhostSource
    },
    get lastGhostBoxes() {
      return engine !== null ? engine.lastGhostBoxes : workerGhostBoxes
    },
    get lastGhostAlpha() {
      return engine !== null ? engine.lastGhostAlpha : workerGhostAlpha
    },
    get lastDrawnBoxes() {
      return engine !== null ? engine.lastDrawnBoxes : workerLastDrawnBoxes
    },
  }
}
