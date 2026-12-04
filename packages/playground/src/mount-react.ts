/** The React stack, loaded only when it is picked — see `StackHandle`. */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ReactDemo, type ReactDemoHandle } from './ReactDemo.js'
import type { StackHandle, StackProps } from './mount-frameworks.js'

export function mountReact(container: HTMLElement, props: StackProps): StackHandle {
  const root = createRoot(container)
  // React's render is asynchronous, so the handle fills in a moment after this
  // returns; until then a control change has nothing to reach, which is fine —
  // the chart mounts with the same values main.ts would have sent.
  const handle: { current: ReactDemoHandle | null } = { current: null }
  root.render(createElement(ReactDemo, { ...props, ref: handle }))
  return {
    setMinimap: (on) => handle.current?.setMinimap(on),
    setMinimapPosition: (position) => handle.current?.setMinimapPosition(position),
    setMinimapSilhouette: (colour) => handle.current?.setMinimapSilhouette(colour),
    setTheme: (partial) => handle.current?.setTheme(partial),
    setRingEnabled: (enabled) => handle.current?.setRingEnabled(enabled),
    setLayoutOptions: (settings, fit) => handle.current?.setLayoutOptions(settings, fit),
    setMode: (mode) => handle.current?.setMode(mode),
    unmount: () => root.unmount(),
  }
}
