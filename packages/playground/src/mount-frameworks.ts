/**
 * What every framework stack hands back once it is mounted: the live controls
 * main.ts drives, and the way to take it down again. The vanilla stack's own
 * handle (`VanillaDemoHandle`) has the same shape.
 *
 * Its own module, and the two stacks behind it in theirs (`mount-vue.ts`,
 * `mount-react.ts`), so that main.ts can load Vue and React only when somebody
 * picks them. The vanilla stack is the default and what every embed shows —
 * the homepage demo included — and it was paying for both frameworks' runtimes
 * on every load without ever starting either.
 */
import type { KladApi, LayoutSettings, Theme } from '@klad/core'
import type { Example, LayoutName, MinimapPosition } from './data.js'
import type { ThemeMode } from './theme.js'

export interface StackHandle {
  setMinimap(on: boolean): void
  setMinimapPosition(position: MinimapPosition): void
  setMinimapSilhouette(colour: string): void
  setTheme(partial: Partial<Theme>): void
  setRingEnabled(enabled: boolean): void
  setLayoutOptions(settings: LayoutSettings, fit: boolean): void
  setMode(mode: ThemeMode): void
  unmount(): void
}

export interface StackProps {
  example: Example
  layout: LayoutName
  mode: ThemeMode
  onDrop: (detail: { ids: string[]; parentId: string | null; mode: string }) => void
  onCentreChange: (id: string | null) => void
  onReady: (api: KladApi) => void
}
