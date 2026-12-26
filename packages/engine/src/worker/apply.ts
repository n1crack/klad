import type { ChartEngine } from '../engine.js'
import type { MainToWorkerMessage } from './protocol.js'

/**
 * Applies one state-changing message to an engine.
 *
 * Shared by the worker, for every message it is sent, and by the host, which
 * replays the messages of a worker that never started into an engine of its
 * own. `init`, `theme` and `render` are about the renderer and the drawing
 * rather than the engine's state, so whoever owns those handles them.
 */
export function applyMessage(engine: ChartEngine, message: MainToWorkerMessage): void {
  switch (message.t) {
    case 'data':
      engine.setData(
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
      engine.setOptions(message.options)
      break
    case 'camera':
      engine.setCamera(message.camera)
      break
    case 'open':
      engine.setOpen(message.index, message.open, message.ring)
      break
    case 'resize':
      engine.setViewport(message.width, message.height, message.dpr)
      break
    case 'highlight':
      engine.setHighlight(message.ids)
      break
    case 'dim':
      engine.setDim(message.ids)
      break
    case 'isolate':
      engine.setIsolate(message.index)
      break
    case 'filter':
      engine.setFilter(message.keep)
      break
    case 'edgeFlow':
      engine.setEdgeFlow(message.flow)
      break
    case 'links':
      engine.setLinks(message.links, message.style)
      break
    case 'keyboardFocus':
      engine.setKeyboardFocus(message.index)
      break
    case 'linkFocus':
      engine.setLinkFocus(message.index)
      break
    case 'overflow':
      engine.setOverflow(message.hide)
      break
    case 'focus':
      engine.setFocus(message.index)
      break
    case 'move':
      engine.animateNextLayout(message.sourceRemap, message.opening)
      break
    case 'selection':
      engine.setSelection(message.ids)
      break
    case 'drag':
      engine.setDrag(message.index)
      break
    case 'drop':
      engine.setDropTarget(message.index, message.mode, message.valid)
      break
    case 'animate':
      engine.setAnimate(message.enabled)
      break
    case 'ring':
      engine.flashRing(message.index)
      break
  }
}
