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
  tagline: Reporting lines, category trees, service maps, disk usage. If your rows have a parent, Klad draws them, in Vue, React or plain JavaScript.
  image:
    src: /hero.png
    alt: A tree of six cards in perspective, floating above their connectors
  actions:
    - theme: brand
      text: Get Started
      link: /guide/getting-started
    - theme: alt
      text: Playground
      link: https://klad.ozdemir.be/playground/
    - theme: alt
      text: View on GitHub
      link: https://github.com/n1crack/klad
---

<section class="home-lead">

## Theo is moving to Engineering

Press and hold Theo Park until the card lifts, then drag it into the Engineering box. The card changes department, both boxes resize around it, and there is now one change to save. Then try it on Ines, who runs Design: department heads can't be moved here.

<Demo example="company" title="An org chart of a thirty-person company with buttons for departments, dotted lines, team columns and direction" :height="620" />

<p class="home-note">Click a card to open its team. A drag without the hold moves the chart, not the people. The + and − buttons zoom, and so does the wheel with ⌘ or Ctrl. Type a name or a job in the filter to see only those people and their managers.</p>

```ts
dragAndDrop: 'hold', // hold a card to pick it up, a plain drag pans
canMove: ({ items, parentId }) => parentId !== 'ceo' && !items.some((person) => person.isHead),
group: (person) => (person.isHead ? { title: person.department, fill: tint(person) } : null),
stack: true, // the "Team columns" button
```

`chart.api.changes()` is the list to send to your server, and `undo()` walks it back. To move people by a handle on the card instead of a hold, set [`dragHandle`](/guide/drag-and-drop#by-a-handle). See [Drag and drop](/guide/drag-and-drop), [Filtering](/guide/filtering), [Group boxes](/guide/layouts#group-boxes) and [Teams as columns](/guide/layouts#teams-as-columns).

</section>

<section class="home-case">
<div>

## Jonas has two managers

Jonas Fischer sells in EMEA and answers to the platform team as well. A tree has one slot for a parent, so the second line is a link, drawn over the chart without moving anyone.

Close his team and the link stays, attached to whoever is still showing.

```ts
links: [
  {
    from: 'jonas',
    to: 'lena',
    label: 'Dotted line',
    arrow: 'end',
  },
],
linkHover: true,
```

[Links across the tree](/api/options#links-across-the-tree)

</div>
<Demo example="links" title="An org chart with labelled dotted lines between people in different departments" :height="480" />
</section>

<section class="home-case">
<div>

## The database is down. Who notices?

`ledger-db` is three calls below the checkout page. The red line is the way its errors travel up. Take down `carrier-rates` instead and a different branch lights up.

```ts
orientation: 'lr',
edgeFlow: (caller, service) =>
  failing.has(service.id),

// when a health check changes `failing`
chart.api.refresh()
```

[Edges that flow](/api/options#edges-that-flow)

</div>
<Demo example="services" title="A service map with a failing database and the affected callers marked" :height="480" />
</section>

<section class="home-case">
<div>

## 110 store managers, and you follow three

A row of 110 cards is unreadable at any zoom. This one draws a few and folds the rest into a single "+107 more". Click it, search, and tick the people you want kept on the chart.

```ts
maxChildren: 3,
pinChildren: (person) =>
  following.has(person.id),
```

[Very wide levels](/guide/wide-levels)

</div>
<Demo example="wide" title="A level of 110 people showing three and a node that stands for the rest" :height="480" />
</section>

<section class="home-case">
<div>

## Which Elif B. Hart?

There are four of them among these 20,000 people. Type the name into _Filter_ and only those four are left, each with the managers above them. Type it into _Find_ and the chart stays whole while _Next_ goes from one to the next, opening teams on the way.

```ts
chart.api.filter('Elif B. Hart')
chart.api.filter(null) // everyone, as you left them

chart.api.findNext('Elif B. Hart')
chart.api.findNext() // the next one
```

[Filtering and finding](/guide/filtering)

</div>
<Demo example="search" title="A 20,000-person org chart with a filter box and a find box" :height="480" />
</section>

<section class="home-case">
<div>

## The shop has a `parent_id` column

Those rows are the input; there is no nested JSON to build. Open _Cookware_ and its subcategories are fetched at that moment. Hold _Knives_, then drag it into _Garden_: `nodeDrop` fires before the move, so your server can still say no.

```ts
layout: 'file',
dragAndDrop: 'hold',
mayHaveChildren: (row) => row.has_children,
loadChildren: (row) =>
  fetch(`/api/categories/${row.id}/children`)
    .then((r) => r.json()),
```

[Nested category tree](/category-tree)

</div>
<Demo example="catalogue" title="Shop categories as an indented list with product counts" :height="480" />
</section>

<section class="home-case">
<div>

## Something is filling the disk

A folder list tells you what is there. Here the width of a slice is its size, so the answer is the widest one. Click it to go inside, and click the middle to come back out.

```ts
layout: 'sunburst',
weight: (file) => file.bytes,
```

[Sunburst](/guide/layouts#sunburst)

</div>
<Demo example="sunburst" title="A project's folders as a wheel, each slice as wide as its size" :height="520" />
</section>

<section class="home-case">
<div>

## Argentina's way to the 2022 final

A knockout bracket is a tree read backwards. The final is the root, and each match's parent is the one its winner played next.

```ts
data: [
  { id: 'final', score: '3–3 (4–2)' },
  { id: 'sf1', parentId: 'final' },
  { id: 'sf2', parentId: 'final' },
  // …
],
orientation: 'rl',
```

[Open it in the playground](https://klad.ozdemir.be/playground/?example=bracket)

</div>
<Demo example="bracket" title="The 2022 World Cup knockout bracket from the round of sixteen to the final" :height="520" />
</section>

## Quick start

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

`data` is a flat array of `{ id, parentId?, ...yours }`, which is usually what your API
already returns. The card is your own component, created only for the nodes on
screen; everything else is drawn on a canvas in a Web Worker. The
[20,000-node chart](https://klad.ozdemir.be/playground/?example=large) has every branch open to try that on.

<p class="home-support">
  If you like this library, please consider giving it a
  <a href="https://github.com/n1crack/klad" target="_blank" rel="noopener">star on GitHub</a>
  or <a href="https://github.com/sponsors/n1crack" target="_blank" rel="noopener">sponsoring the project</a>.
</p>

<style>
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
