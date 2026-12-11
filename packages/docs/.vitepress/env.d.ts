/**
 * Vite resolves a CSS side-effect import at build time and hands TypeScript
 * nothing to go on; without this the theme entry does not type-check. Normally
 * `vite/client` supplies this, but Vite is a transitive dependency of
 * VitePress here rather than a direct one, so it does not resolve from this
 * package.
 */
declare module '*.css'

/** Plain `tsc` does not read single-file components; VitePress compiles them. */
declare module '*.vue' {
  import type { Component } from 'vue'
  const component: Component
  export default component
}

/** Hash of the bundled playground build — see `playgroundBuild` in config.ts. */
declare const __PLAYGROUND_BUILD__: string
