---
layout: home
# SEO <title> for the home page (the hero above is separate). `titleTemplate:
# false` keeps VitePress from appending "| Klad" on top of a title that already
# starts with the name.
title: Klad — Canvas org chart and tree engine for Vue, React and JS
titleTemplate: false

hero:
  name: Klad
  # Part of the page's <h1>, so it carries the words people search for.
  text: Org Chart & Tree View Engine
  tagline: Draw a tree the way it wants to be read — tiered, indented, radial or as a wheel
  image:
    src: /hero.png
    alt: A tree of six cards in perspective, floating above their connectors
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: Reference
      link: /api/options
    - theme: alt
      text: View on GitHub
      link: https://github.com/n1crack/klad

features:
  - title: ⚡ Built for very large trees
    details: The tree is laid out and drawn on a canvas inside a Web Worker, so the main thread stays free. No DOM per node, ever — which is the one thing a chart made of elements cannot avoid.
    link: /org-chart
    linkText: Org chart
  - title: 🌳 The shape is a setting
    details: An org chart, a file explorer, a radial dendrogram, a wheel you can drill into. Change one option; the data stays exactly as it was.
    link: /tree-view
    linkText: Tree view
  - title: 🗂️ Nested categories as they are stored
    details: Product categories, menus and taxonomies straight from a parent_id table. Drag a category to a new parent, load subcategories on demand, filter to what matches.
    link: /category-tree
    linkText: Category tree
  - title: 🧩 Your components on top
    details: A Vue slot, a React render prop, or plain DOM. Real components mount only for the nodes on screen and zoomed in far enough to read, pooled and reused as you move.
---

<script setup>
// `withBase`, because these are raw `src` values and not VitePress links: the
// router prefixes `base` onto its own links, and nothing prefixes it onto
// these. The playground is a separate Vite app copied in under `public/`, not
// one of VitePress's own routes.
import { ref } from 'vue'
import { withBase } from 'vitepress'

// The claim this page used to make in prose — one library, several shapes —
// made instead by the thing itself. Each tab is a playground example in embed
// mode; switching one swaps the frame's `src`, and the app's bundle is already
// cached by then.
//
// The radial only earns its tab because it opens two generations deep rather
// than all four: its names run OUTWARD along their own spoke, so every extra
// ring puts another word on the same line, and a fitted wheel four deep has
// them running into each other. Closed, it is legible and the branches are an
// invitation — see the example's `collapsedByDefault`.
const demos = [
  { id: 'slots', label: 'Org chart', alt: 'An org chart of coloured cards you can pan, zoom and expand' },
  { id: 'file-tree', label: 'File tree', alt: 'A tree as indented file-explorer rows' },
  { id: 'radial', label: 'Radial', alt: 'A tree with the root at the centre and generations as rings' },
  { id: 'sunburst', label: 'Sunburst', alt: 'A tree as a wheel of nested arc segments you can drill into' },
]
const current = ref(demos[0])

// The frame stays see-through until the app inside has drawn, and then fades
// in: the box behind it is already the playground's own paper and dot grid
// (see `.home-demo-frame`), so a reader watching it load sees the grid settle
// into a chart rather than a white rectangle flash and get replaced. Reset
// per tab, since each tab is a fresh frame.
const loaded = ref(false)
const pick = (demo) => {
  if (demo.id === current.value.id) return
  loaded.value = false
  current.value = demo
}
</script>

<section class="home-demo-section" aria-labelledby="home-demo-title">
  <p class="home-demo-eyebrow">Live, not a screenshot</p>
  <h2 id="home-demo-title" class="home-demo-title">Drag it, zoom it, open a branch</h2>
  <p class="home-demo-lede">One dataset, four shapes. Open a card to see who reports to it.</p>
  <div class="home-demo-tabs" role="tablist" aria-label="Layout">
    <button
      v-for="demo in demos"
      :key="demo.id"
      role="tab"
      type="button"
      :class="{ 'is-active': demo.id === current.id }"
      :aria-selected="demo.id === current.id"
      @click="pick(demo)"
    >{{ demo.label }}</button>
  </div>
  <div class="home-demo">
    <div class="home-demo-frame">
      <iframe
        :key="current.id"
        :class="{ 'is-loaded': loaded }"
        :src="withBase(`/playground/?example=${current.id}&embed=1`)"
        :title="current.alt"
        loading="lazy"
        @load="loaded = true"
      />
    </div>
  </div>
</section>

## Quick Start

::: tabs key:stack

== Vanilla

```bash
npm install @klad/core
```

```ts
import { createKlad } from '@klad/core'

const chart = createKlad(document.getElementById('chart')!, {
  data: [
    { id: 'ceo', name: 'Jamie Fox', title: 'CEO' },
    { id: 'cto', parentId: 'ceo', name: 'Amy Chen', title: 'CTO' },
    { id: 'cfo', parentId: 'ceo', name: 'Priya Rao', title: 'CFO' },
  ],
  nodeSize: { w: 180, h: 64 },
  label: (item) => String(item.name ?? ''),
})
```

== Vue

```bash
npm install @klad/vue
```

```vue
<script setup lang="ts">
import { Klad, type Options } from '@klad/vue'

const options: Options = {
  data: [
    { id: 'ceo', name: 'Jamie Fox', title: 'CEO' },
    { id: 'cto', parentId: 'ceo', name: 'Amy Chen', title: 'CTO' },
    { id: 'cfo', parentId: 'ceo', name: 'Priya Rao', title: 'CFO' },
  ],
  nodeSize: { w: 180, h: 64 },
  label: (item) => String(item.name ?? ''),
}
</script>

<template>
  <Klad :options="options" style="width: 100%; height: 100vh" />
</template>
```

== React

```bash
npm install @klad/react
```

```tsx
import { Klad, type Options } from '@klad/react'

const options: Options = {
  data: [
    { id: 'ceo', name: 'Jamie Fox', title: 'CEO' },
    { id: 'cto', parentId: 'ceo', name: 'Amy Chen', title: 'CTO' },
    { id: 'cfo', parentId: 'ceo', name: 'Priya Rao', title: 'CFO' },
  ],
  nodeSize: { w: 180, h: 64 },
  label: (item) => String(item.name ?? ''),
}

export function Chart() {
  return <Klad options={options} style={{ width: '100%', height: '100vh' }} />
}
```

:::

Pan, zoom, click, keyboard navigation. `data` is flat — `{ id, parentId?, ...yours }` —
so the array from your API is usually already the right shape.

<p class="home-support">
  If you like this library, please consider giving it a
  <a href="https://github.com/n1crack/klad" target="_blank" rel="noopener">star on GitHub</a>
  or <a href="https://github.com/sponsors/n1crack" target="_blank" rel="noopener">sponsoring the project</a>.
</p>

<style>
/*
 * The live demo. An iframe rather than a component built into this theme: the
 * playground is already a built app served from under this site, so framing it
 * means the example, its cards' CSS and its data have ONE implementation —
 * and a screenshot of a chart engine is the one thing that cannot show what it
 * does.
 *
 * A fixed height rather than an aspect ratio: what the frame is worth showing
 * is the top few levels at a readable zoom, and that is a number of pixels,
 * not a proportion of the width. `lazy` on the iframe — it is below the fold
 * on most screens, and it starts a Web Worker.
 */
.vp-doc .home-demo-section {
  margin: 3.5rem 0 3.5rem;
  text-align: center;
}
/* Scoped under .vp-doc and doubled up so they out-specify VitePress's own
   `.vp-doc h2` / `.vp-doc p`, which would add a rule above the heading and
   pull the lede to the left. */
.vp-doc .home-demo-section .home-demo-eyebrow {
  margin: 0 0 0.4rem;
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--vp-c-brand-1);
}
.vp-doc .home-demo-section .home-demo-title {
  margin: 0;
  padding: 0;
  border: 0;
  font-size: clamp(1.5rem, 1.1rem + 1.6vw, 2rem);
  line-height: 1.2;
  letter-spacing: -0.02em;
}
.vp-doc .home-demo-section .home-demo-lede {
  margin: 0.6rem auto 1.4rem;
  max-width: 34rem;
  color: var(--vp-c-text-2);
}

/*
 * The live demo. An iframe rather than a component built into this theme: the
 * playground is already a built app served from under this site, so framing it
 * means the example, its cards' CSS and its data have ONE implementation —
 * and a screenshot of a chart engine is the one thing that cannot show what it
 * does.
 *
 * The frame's signature is a hairline that runs from the site's blue into the
 * coral of the demo's second branch — the chart's own two colours, held at a
 * whisper so the cards inside stay the brightest thing in view — and a long,
 * soft shadow that lifts it off the page without a border box around it.
 *
 * A fixed height rather than an aspect ratio: what the frame is worth showing
 * is the top few levels at a readable zoom, and that is a number of pixels,
 * not a proportion of the width. `lazy` on the iframe — it starts a Web Worker.
 */
.vp-doc .home-demo {
  --home-demo-paper: #f0f0f0;
  --home-demo-dot: rgba(128, 132, 148, 0.22);
  position: relative;
  padding: 1px;
  border-radius: 20px;
  background: linear-gradient(
    120deg,
    color-mix(in srgb, #4f7df3 45%, var(--vp-c-divider)),
    var(--vp-c-divider) 45%,
    var(--vp-c-divider) 55%,
    color-mix(in srgb, #f2715a 45%, var(--vp-c-divider))
  );
  box-shadow:
    0 1px 2px rgba(15, 23, 42, 0.06),
    0 24px 48px -24px rgba(37, 56, 120, 0.28);
  text-align: left;
}
.dark .vp-doc .home-demo {
  --home-demo-paper: #202020;
  box-shadow:
    0 1px 2px rgba(0, 0, 0, 0.4),
    0 24px 48px -24px rgba(0, 0, 0, 0.7);
}
/* The playground's own paper and dot grid, painted here too, so the frame
   reads as the chart's surface from the first paint — before the app inside
   has loaded — and the chart arrives onto it rather than replacing a blank. */
.vp-doc .home-demo-frame {
  height: 520px;
  overflow: hidden;
  border-radius: 19px;
  background-color: var(--home-demo-paper);
  background-image: radial-gradient(var(--home-demo-dot) 1px, transparent 1.2px);
  background-size: 26px 26px;
}
.vp-doc .home-demo iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  opacity: 0;
  transition: opacity 320ms cubic-bezier(0.23, 1, 0.32, 1);
}
.vp-doc .home-demo iframe.is-loaded {
  opacity: 1;
}
@media (prefers-reduced-motion: reduce) {
  .vp-doc .home-demo iframe {
    transition: none;
  }
}
@media (max-width: 640px) {
  .vp-doc .home-demo-frame {
    height: 420px;
  }
}

/* A segmented control, centred over the frame: four is few enough to show
   them all, and the whole point is that the reader can see there are four.
   Scrollable rather than wrapped on a narrow screen, so the frame below never
   moves. */
.vp-doc .home-demo-tabs {
  display: inline-flex;
  max-width: 100%;
  gap: 2px;
  margin: 0 auto 1rem;
  padding: 3px;
  overflow-x: auto;
  scrollbar-width: none;
  border-radius: 999px;
  background: var(--vp-c-default-soft);
}
.vp-doc .home-demo-tabs::-webkit-scrollbar {
  display: none;
}
.vp-doc .home-demo-tabs button {
  flex: 0 0 auto;
  padding: 0.4rem 1rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--vp-c-text-2);
  font-size: 0.85rem;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  transition:
    color 160ms ease,
    background-color 160ms ease,
    box-shadow 160ms ease,
    transform 160ms cubic-bezier(0.23, 1, 0.32, 1);
}
@media (hover: hover) and (pointer: fine) {
  .vp-doc .home-demo-tabs button:hover {
    color: var(--vp-c-text-1);
  }
}
.vp-doc .home-demo-tabs button:active {
  transform: scale(0.97);
}
.vp-doc .home-demo-tabs button.is-active {
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg);
  box-shadow:
    0 1px 2px rgba(15, 23, 42, 0.1),
    0 0 0 1px var(--vp-c-divider);
}
.dark .vp-doc .home-demo-tabs button.is-active {
  background: var(--vp-c-bg-elv);
}
/* All four on a phone's width, rather than the last one cut off and only
   discoverable by scrolling a strip nobody knows scrolls. After the rules
   above, which it overrides at the same specificity. */
@media (max-width: 640px) {
  .vp-doc .home-demo-tabs {
    display: flex;
  }
  .vp-doc .home-demo-tabs button {
    flex: 1 1 0;
    padding: 0.4rem 0.3rem;
    font-size: 0.8rem;
  }
}

/* Scoped under .vp-doc so it out-specifies VitePress's own `.vp-doc p` margin
   rule — otherwise `margin-left/right: 0` from that rule wins and the box sticks
   to the left instead of centring. */
.vp-doc .home-support {
  margin: 3.5rem auto 1rem;
  max-width: 560px;
  padding: 0.9rem 1.25rem;
  text-align: center;
  font-size: 0.9rem;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
}
.vp-doc .home-support a {
  font-weight: 500;
  color: var(--vp-c-brand-1);
  text-decoration: none;
}
.vp-doc .home-support a:hover {
  text-decoration: underline;
}
</style>
