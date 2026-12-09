import type { Tree } from '../tree.js'
import type { Camera } from '../viewport.js'
import type { Orientation } from '../layout/orientation.js'
import type { GroupHead } from '../layout/groups.js'
import type { LayoutName } from '../layout/index.js'
import type { DropMode } from '../drag/drop-target.js'
import type { LodThresholds } from '../render/lod.js'
import type { EdgeStyle } from '../render/renderer.js'
import type { Bounds } from '../types.js'
import type { LinkStyle } from '../engine.js'

/**
 * The structural half of a `Tree` — every field is a transferable typed array.
 * `indexToId`/`idToIndex` stay on the main thread: the worker addresses nodes by
 * index and never needs a user-facing id.
 */
export interface WireTree {
  count: number
  parent: Int32Array
  childStart: Int32Array
  childIndex: Int32Array
  roots: Int32Array
  depth: Int32Array
  order: Int32Array
}

export function toWireTree(tree: Tree): WireTree {
  return {
    count: tree.count,
    parent: tree.parent,
    childStart: tree.childStart,
    childIndex: tree.childIndex,
    roots: tree.roots,
    depth: tree.depth,
    order: tree.order,
  }
}

/**
 * Rebuilds a `Tree` from wire arrays, synthesising ids. `pruneToVisible` and
 * `layout` both require a full `Tree`, and neither reads the ids.
 */
export function wireTreeToTree(wire: WireTree): Tree {
  const indexToId: string[] = Array.from({ length: wire.count })
  const idToIndex = new Map<string, number>()
  for (let i = 0; i < wire.count; i++) {
    const id = String(i)
    indexToId[i] = id
    idToIndex.set(id, i)
  }
  return {
    count: wire.count,
    indexToId,
    idToIndex,
    parent: wire.parent,
    childStart: wire.childStart,
    childIndex: wire.childIndex,
    roots: wire.roots,
    depth: wire.depth,
    order: wire.order,
    warnings: [],
  }
}

export interface EngineOptions {
  spacingX: number
  spacingY: number
  orientation: Orientation
  rtl: boolean
  /**
   * Which layout to lay the tree out with, by NAME — see `layout/index.ts`'s
   * `LAYOUTS`. A name rather than a `LayoutFn` because this interface is the
   * worker's wire format and a function cannot survive `postMessage`; a caller
   * with a layout of their own drives `resolveLayout` from the pure core
   * instead. Defaults to `'tidy'`, the 1.0 behaviour.
   */
  layout: LayoutName
  /**
   * The connector style, overriding the one the layout would pick — see
   * `EdgeStyle` and `layout/index.ts`'s `edgeStyleForLayout`.
   *
   * `undefined`, the default, lets the layout decide, which is right almost
   * always: the elbow that reads correctly on a tiered chart reads as a
   * mistake on a file list. This is for the chart that wants one of the other
   * answers anyway — a tidy tree with straight centre-to-centre lines, or one
   * with no connectors at all because its own cards carry the structure.
   *
   * Unlike a layout, a style is a string and crosses `postMessage` intact, so
   * it can be an option rather than something a caller has to reach past this
   * interface for.
   */
  edgeStyle?: EdgeStyle | undefined
  /**
   * Per-level step in world units, whose meaning is per-layout — the `file`
   * indent, the `sunburst` ring thickness. `undefined` lets each
   * layout derive one from the node sizes it was handed. See
   * `LayoutOptions.step`.
   */
  layoutStep?: number | undefined
  /** `file` only: gap between consecutive rows; defaults to `spacingY`. */
  rowGap?: number | undefined
  /**
   * `sunburst` only: SOURCE index of the node the wheel is centred on, or `-1`
   * for the default centre. Changing it relayouts, and — unlike every other
   * option — animates, because the two layouts it sits between are the same
   * nodes in the same index space at different geometry. See
   * `LayoutOptions.focus` and the engine's polar transition.
   */
  focus?: number | undefined
  /** `sunburst` only: how many rings below the hub are drawn. See
   * `LayoutOptions.maxRings`. */
  maxRings?: number | undefined
  /**
   * `tidy`, top-down only: the most columns a stacked parent's children are
   * split into. `0` or `undefined` (the default) stacks nobody, and the layout
   * is the plain tidy tree. Which parents stack is the engine's call — those
   * whose children are mostly leaves; see `layout/stack.ts`.
   */
  stackColumns?: number | undefined
  /** How many cards a stacked column holds before the next one starts.
   * Defaults to 6. Ignored without `stackColumns`. */
  stackRows?: number | undefined
  /**
   * `tidy` only: a box behind each team — a manager and the people under
   * them. Spreads the cards across a row by twice `TEAM_PAD` so the boxes
   * keep `spacingX` between them. See `render/teams.ts`.
   */
  teamBoxes?: boolean | undefined
  /**
   * Whether nodes are filled by which top-level branch they belong to, from
   * `Theme.palette`. Omitted, the layout decides: on for `sunburst`, whose
   * sectors have neither position nor connectors to carry structure and so
   * need colour to do it, and off for everything else, where a plain bordered
   * card is both the better default and the one that lets a host's own card
   * styling show. See `render/palette.ts` for the rules the colours follow.
   */
  colourBranches?: boolean | undefined
  lod: LodThresholds
  /**
   * Device-pixel cell size for block-tier occupancy-grid decimation, or `0` to
   * disable (the default). When > 0, `render()` draws at most one node and one
   * edge per cell at the `block` LOD tier — a main-thread-path optimisation for
   * huge trees. Enabled by the host only on the in-process engine; the worker's
   * engine keeps `0`, so the worker path is unchanged. See `render/decimate.ts`.
   */
  blockDecimation: number
  /**
   * Whether the host draws its own card over every node at the `full` tier
   * (core's DOM overlay, `renderNode`). When it does, the canvas draws no
   * labels at that tier: the card is the text, and a label under it is only
   * ever seen where the two disagree — around a card still growing in on an
   * expand, or one a framework has not filled in yet — as a second, larger
   * name showing through from behind. Defaults to `false`.
   */
  overlayCards: boolean
}

/**
 * Every main-thread message, before the clock envelope below is added. Split
 * out from `MainToWorker` itself purely so `host.ts` can build a message
 * without restating the timestamp at each call site.
 */
export type MainToWorkerMessage =
  | {
      t: 'init'
      canvas: unknown
      dpr: number
      width: number
      height: number
      theme: unknown
      /** Whether each frame is handed back as an `ImageBitmap` for the host to
       * put on screen (see `frame.bitmap`), rather than the canvas being the
       * visible one. */
      present: boolean
    }
  /** `unloaded` is SOURCE-indexed and marks nodes whose children the host has
   * not fetched yet — see `ChartEngine.setData`. `null` for a host that loads
   * nothing on demand, which is the common case and puts nothing on the wire. */
  | {
      t: 'data'
      tree: WireTree
      sizes: Float64Array
      labels: string[]
      open: Uint8Array
      unloaded: Uint8Array | null
      /** The filter and cap masks for THIS tree — see `ChartEngine.setData`.
       * They travel with the data because arriving after it cost the move its
       * transition: the worker renders after every message. */
      keep: Uint8Array | null
      hide: Uint8Array | null
      weights: Float64Array | null
      groupTitles: (GroupHead | null)[] | null
    }
  | { t: 'options'; options: Partial<EngineOptions> }
  | { t: 'camera'; camera: Camera }
  /**
   * "Draw a frame." Carries no payload of its own — everything it needs is
   * the `now` every message carries (see `MainToWorker` below). Exists
   * because a host driving an animation has to be able to ask for a frame at
   * a specific instant without also restating some piece of state; the old
   * code re-sent a `camera` message purely as a "please draw" trigger.
   */
  | { t: 'render' }
  /** `ring` mirrors `ChartEngine.setOpen`'s third argument — see its
   * docblock in engine.ts. Sent as a definite `boolean` (never omitted)
   * because `ChartHost.setOpen` resolves the caller's optional argument to a
   * concrete value before this message is ever built, so the wire type
   * doesn't need to repeat the "defaults to true" nuance. */
  | { t: 'open'; index: number; open: boolean; ring: boolean }
  /** Arms the confirmation ring on `index` without touching open state — see
   * `ChartEngine.flashRing`. */
  | { t: 'ring'; index: number }
  | { t: 'resize'; width: number; height: number; dpr: number }
  | { t: 'highlight'; ids: Uint32Array | null }
  | { t: 'isolate'; index: number }
  /** Reduces the visible tree to the nodes in `keep` — see
   * `ChartEngine.setFilter`. `null` for no filter. */
  | { t: 'filter'; keep: Uint8Array | null }
  /** Which connectors flow, SOURCE-indexed by the child — see
   * `ChartEngine.setEdgeFlow`. `null` for none. */
  | { t: 'edgeFlow'; flow: Uint8Array | null }
  /** Extra links, SOURCE-indexed pairs — see `ChartEngine.setLinks`. */
  | { t: 'links'; links: Int32Array | null; style: LinkStyle | null }
  /** See `ChartEngine.setLinkFocus`. */
  | { t: 'linkFocus'; index: number }
  /** Removes the nodes a capped level pushed out of view — see
   * `ChartEngine.setOverflow`. */
  | { t: 'overflow'; hide: Uint8Array | null }
  /** Centres a sunburst on one node — see `ChartEngine.setFocus`. `-1` for the
   * default centre. */
  | { t: 'focus'; index: number }
  /** The next relayout is a move — see `ChartEngine.animateNextLayout`. */
  | { t: 'move'; sourceRemap: Int32Array | null; opening: boolean }
  | { t: 'selection'; ids: Uint32Array | null }
  | { t: 'drag'; index: number }
  /** The drop preview — see `ChartEngine.setDropTarget`. Paint-only, like
   * `highlight` and `selection`. */
  | { t: 'drop'; index: number; mode: DropMode; valid: boolean }
  | { t: 'animate'; enabled: boolean }
  /**
   * Paint-only, mirroring `Renderer.setTheme` — carries an already-resolved
   * `Theme` (never a `Partial<Theme>`; the main thread resolves it before
   * this is sent, same as `init`'s own `theme` field does). Structured-cloned
   * rather than transferred: a `Theme` is a handful of strings/numbers, not a
   * typed array, so there is nothing worth transferring here.
   */
  | { t: 'theme'; theme: unknown }

/**
 * Every message the worker receives, stamped with the MAIN THREAD's clock at
 * the moment it was sent. The worker renders after each one, and renders with
 * this timestamp — it never reads a clock of its own.
 *
 * This is not a micro-optimisation, it is a correctness requirement, for two
 * independent reasons:
 *
 *  - A dedicated Worker does NOT share the document's time origin: its
 *    `performance.now()` counts from when the WORKER was created, so it runs
 *    behind the main thread's by however long the page had been alive at that
 *    point. An engine whose transition was started from one clock and then
 *    advanced with the other doesn't drift a little; it computes a progress
 *    that is wrong by seconds and finishes the transition on the spot.
 *  - Even with a shared origin, a clock read in the worker is read when the
 *    message is DEQUEUED, not when the frame it belongs to began. That skew —
 *    postMessage latency plus whatever else is queued — varies frame to
 *    frame, so the toggle camera anchor (which solves the camera on the main
 *    thread to pin a node at where its tween puts it at `now`) would be
 *    holding the camera for time T while the canvas painted the node at
 *    T + skew: a pinned node that jitters sideways for the whole transition.
 *
 * Stamped centrally by `host.ts`'s `post`, so no call site has to remember.
 */
export type MainToWorker = MainToWorkerMessage & { now: number }

export type WorkerToMain =
  /**
   * `sectors` mirrors `ChartEngine.sectors`: the polar geometry of a sunburst
   * layout, `null` for every rectangular one. It has to cross the boundary
   * because the main-thread host runs its OWN hit-test against the boxes it
   * was sent — it never calls the worker engine's — and a sunburst's bounding
   * boxes overlap heavily near the centre, so a box hit-test there resolves to
   * the wrong node. The host feeds this to the same `hitTestSector` the engine
   * uses, which is exactly why that function lives in `layout/sunburst.ts`
   * rather than inside the engine.
   */
  | {
      t: 'layout'
      boxes: Float64Array
      bounds: Bounds
      visibleToSource: Int32Array
      sectors: Float64Array | null
    }
  /** `transitioning`/`ringActive` mirror `ChartEngine.transitioning` /
   * `ChartEngine.ringActive` at the moment this frame was drawn, so the
   * main-thread host can tell a caller whether to keep scheduling frames
   * without a worker round trip of its own. Both are threaded through
   * separately — see `ChartEngine.ringActive`'s docblock for why the ring
   * can still need frames after the layout transition has already ended.
   *
   * `lastDrawnBoxes` mirrors `ChartEngine.lastDrawnBoxes` exactly: interpolated
   * boxes for exactly the source indices in `visible`, same order, `null`
   * whenever `transitioning` is false. Bounded by `visible.length` (the
   * near-viewport drawn set), never by total node count — this is what lets
   * the main-thread host's DOM overlay and camera anchor track the SAME
   * per-frame geometry the worker's canvas just painted, without streaming
   * the whole (potentially 50k-node) layout across the boundary every
   * frame. Transferred, not structured-cloned, when present — see
   * chart.worker.ts. */
  | {
      t: 'frame'
      /** Whether this frame answers a `render` the host is waiting on. A frame
       * the worker drew on its own (a change no `render` followed) is not
       * counted against those. */
      forRender: boolean
      visible: Uint32Array
      transitioning: boolean
      ringActive: boolean
      lastDrawnBoxes: Float64Array | null
      /** Mirrors `ChartEngine.lastDrawnAlpha` exactly: the reveal alpha for
       * exactly the source indices in `visible`, same order, `null` whenever
       * nothing on screen is fading. Bounded by `visible.length` like
       * `lastDrawnBoxes`, and transferred the same way when present — this is
       * what lets the main-thread host's DOM overlay honour the same fade the
       * worker's canvas just painted with. */
      lastDrawnAlpha: Float32Array | null
      /** Mirrors `ChartEngine.transitionStartedAt` — the origin the running
       * transition's curve is measured from, `null` when none is running. A
       * host advancing its own animation in lockstep with the transition (the
       * toggle camera anchor) has to measure from this exact value; see the
       * getter's docblock for why it cannot be inferred from the host's own
       * frame clock in worker mode. */
      transitionStartedAt: number | null
      /** Mirrors `ChartEngine.lastGhostSource` and its two companions: the
       * nodes on their way OUT this frame, so the main thread's DOM overlay
       * can fade their cards instead of dropping them. Three aligned arrays,
       * `null` together whenever nothing is leaving — which is every frame
       * except the tail of a collapse or a swap. */
      ghostSource: Uint32Array | null
      ghostBoxes: Float64Array | null
      ghostAlpha: Float32Array | null
      /** Mirrors `ChartEngine.lastStuckGroupTitles`. Transferred when present. */
      stuckGroupTitles: Float64Array | null
      /** The picture this frame drew, when the host presents frames itself
       * (`init.present`). Transferred, never copied. An `ImageBitmap`, typed
       * loosely because this module is built without the DOM lib. */
      bitmap: unknown
    }
  | { t: 'error'; message: string }
