# Klad

[![CI](https://github.com/n1crack/klad/actions/workflows/ci.yml/badge.svg)](https://github.com/n1crack/klad/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@klad/core?color=cb3837&logo=npm&logoColor=white&label=npm)](https://www.npmjs.com/package/@klad/core)
[![gzip size](https://img.shields.io/bundlejs/size/@klad/core?label=gzip)](https://bundlejs.com/?q=%40klad%2Fcore)
[![licence](https://img.shields.io/npm/l/@klad/core?label=licence)](LICENSE)

Klad draws trees: org charts, file trees, hierarchies of any size. Layout and
drawing run on a `<canvas>` in a Web Worker. Your own components (plain DOM,
Vue or React) are mounted only for the nodes on screen and large enough to
read, so the work done for each frame depends on what is in view, not on the
size of the tree.

[Documentation](https://klad.ozdemir.be): guide, API reference and a
playground with every example.

## Packages

| Package                           | For                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| [`@klad/core`](packages/core)     | No framework. One function, `createKlad`.                                               |
| [`@klad/vue`](packages/vue)       | Vue 3: `<Klad>` with a `#node` slot, and `useKlad()`.                                   |
| [`@klad/react`](packages/react)   | React: `<Klad>` with a render prop and a ref.                                           |
| [`@klad/engine`](packages/engine) | Layout, viewport, renderer and worker protocol, no DOM. Only for writing a new binding. |

The Vue and React packages bring `@klad/core` and `@klad/engine` with them, so
install only the one you use.

## Install

```bash
npm install @klad/core   # no framework
npm install @klad/vue    # Vue >=3.5 <4
npm install @klad/react  # React >=19
```

## Quick start

```ts
import { createKlad } from '@klad/core'

const chart = createKlad(document.getElementById('chart')!, {
  data: [
    { id: 'ceo', name: 'Jamie Fox', title: 'CEO' },
    { id: 'cto', parentId: 'ceo', name: 'Amy Chen', title: 'CTO' },
    { id: 'cfo', parentId: 'ceo', name: 'Priya Rao', title: 'CFO' },
  ],
})

chart.on('nodeClick', ({ id, item }) => console.log('clicked', id, item))
// later: chart.destroy()
```

`data` is a flat array of `{ id, parentId?, ...your fields }`. It is the only
required option. Nodes default to 180×64 and take their label from `name`,
`label`, `title` or `id`, in that order. An item whose `parentId` matches no
other item becomes a root and fires a `warning` event.

## Features

- **Layouts:** `tidy` (an org chart, in four orientations and right-to-left),
  `file` (indented rows) and `sunburst` (a wheel you can drill into). Switch
  with `layout`.
- **Your own cards** through `renderNode`, the Vue slot or the React render
  prop. Zoomed out, the canvas draws labels, then plain shapes.
- **Big and lazy trees:** `collapsedByDefault`, `loadChildren` to fetch a
  node's children when it is first opened, and `maxChildren` to roll a long
  row of children into one node.
- **Group boxes:** `group` draws a titled box round a branch, such as a
  department, in colours of its own. A box's title stays on screen while any
  of the box does.
- **Team columns:** `stack` lists a manager's reports in short columns
  instead of one long row.
- **Links** between any two nodes, outside the tree: dotted-line reports,
  dependencies.
- **Editing:** `dragAndDrop` moves a node, or the selection, to a new parent
  or between siblings, by mouse, finger or keyboard, from anywhere on the card
  or by a `dragHandle`. `add`, `remove`, `move`, with
  undo and redo.
- **Zoomed out:** `cardPreview` opens a node's full card on hover, click or tap
  while the chart is too small to show them.
- **Finding things:** `search`, `filter`, `highlight`, `dim`, `pathTo`, `reveal`.
- **Getting around:** a minimap, keyboard navigation, and an arrow at the edge
  of the view wherever a line leads off it.
- **Export:** `toSVG`, `toBlob` (PNG) and `print` draw the whole tree as it is
  open, not only the part in view.
- **Themes:** every colour and size is a `theme` token. `DEFAULT_THEME` and
  `DARK_THEME` ship with it.

## Node sizes are declared

```ts
nodeSize: Size | ((item: NodeData) => Size) // Size = { w: number; h: number }
```

Layout runs in a Web Worker, which has no DOM, so Klad cannot measure your
cards. You give it each node's size. If your chart is small and every card's
height depends on its content, a DOM-based chart will suit you better.

When a size changes, `api.refresh()` lays the tree out again and keeps what is
open, the camera and the highlight.

## Accessibility

A canvas is invisible to screen readers and to keyboard focus, so the chart
keeps a hidden DOM tree beside it: `role="tree"` with one `role="treeitem"` row
per node, `aria-expanded` and `aria-level` kept in sync. The rows are clipped
rather than `display: none`, which would hide them from assistive technology
too, and use `content-visibility: auto` to stay cheap on a large tree.

| Key               | Effect                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `↑` / `↓`         | Previous / next row.                                                                                      |
| `→`               | Opens a closed node; on an open one, moves to its first child.                                            |
| `←`               | Closes an open node; on a closed one or a leaf, moves to its parent.                                      |
| `Enter` / `Space` | Opens or closes the focused node.                                                                         |
| `Shift` + `Space` | Selects the focused node, or stops. Needs `selection`.                                                    |
| `Home` / `End`    | First / last row.                                                                                         |
| `m`               | Picks the focused node up; `m` again drops it where focus is. `Escape` puts it back. Needs `dragAndDrop`. |

Moving focus pans the camera to the focused node and rings it for as long as it
has focus. When that node is closed away or removed, focus goes to the nearest
one above it. Say what the chart is with `ariaLabel: 'Company org chart'`; a
screen reader calls it "Tree" otherwise.

## Browser support

Klad draws in a Web Worker through `OffscreenCanvas`. If that is not possible
(a CSP that blocks worker scripts, a worker script that does not load, no
`OffscreenCanvas`, a canvas whose 2D context is already taken), it draws on the main thread instead and says why
with `console.warn`. Options, events and API stay the same. `worker: false`
asks for the main thread.

The worker also starts when the scripts come from another origin than the page,
such as a Vite dev server beside your app server or a CDN, as long as they are
served with CORS headers. A CSP then has to allow `blob:` in `worker-src`.

It needs `Worker`, `OffscreenCanvas`, `ResizeObserver` and Canvas2D, which
every current browser has. Published as ESM only.

## Development

A pnpm workspace (`pnpm@10.13.1`, Node `>=22.12.0`).

```bash
pnpm install
pnpm dev        # the playground
pnpm docs       # the documentation site
pnpm test       # every package; browser tests run in a real Chromium
pnpm typecheck
pnpm lint
pnpm build
```

The playground (`packages/playground`) has every example from the docs, with
live controls, and a 20,000-node stress test.

[CONTRIBUTING.md](CONTRIBUTING.md) explains how the packages fit together and
how a release is cut. What comes next is on the
[roadmap](https://klad.ozdemir.be/roadmap).

## License

[MIT](LICENSE), © Yusuf Özdemir.
