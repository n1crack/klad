/** The Vue stack, loaded only when it is picked — see `StackHandle`. */
import { createApp } from 'vue'
import type { LayoutSettings, Theme } from '@klad/core'
import type { MinimapPosition } from './data.js'
import type { StackHandle, StackProps } from './mount-frameworks.js'
import type { ThemeMode } from './theme.js'
import VueDemo from './VueDemo.vue'

export function mountVue(root: HTMLElement, props: StackProps): StackHandle {
  const app = createApp(VueDemo, {
    example: props.example,
    layout: props.layout,
    mode: props.mode,
    onDrop: props.onDrop,
    onCentreChange: props.onCentreChange,
    onReady: props.onReady,
  })
  // VueDemo exposes its controls through `defineExpose`; `app.mount()` returns
  // exactly that exposed public instance for the root component.
  const instance = app.mount(root) as unknown as {
    setMinimap: (on: boolean) => void
    setMinimapPosition: (position: MinimapPosition) => void
    setMinimapSilhouette: (colour: string) => void
    setTheme: (partial: Partial<Theme>) => void
    setRingEnabled: (enabled: boolean) => void
    setLayoutOptions: (settings: LayoutSettings, fit: boolean) => void
    setMode: (mode: ThemeMode) => void
  }
  return {
    setMinimap: (on) => instance.setMinimap(on),
    setMinimapPosition: (position) => instance.setMinimapPosition(position),
    setMinimapSilhouette: (colour) => instance.setMinimapSilhouette(colour),
    setTheme: (partial) => instance.setTheme(partial),
    setRingEnabled: (enabled) => instance.setRingEnabled(enabled),
    setLayoutOptions: (settings, fit) => instance.setLayoutOptions(settings, fit),
    setMode: (mode) => instance.setMode(mode),
    unmount: () => app.unmount(),
  }
}
