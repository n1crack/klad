---
title: Options
description: 'Every option createKlad takes: data, layouts, node size, labels, spacing, minimap, selection, drag and drop, theming and worker mode.'
---

# Options

The object passed to `createKlad` (or the `options` prop on the Vue and
React components). Only `data` is required — everything below has a default
that produces a usable chart.

## Data

| Option     | Type                         | Default                           |                                                                                                                                        |
| ---------- | ---------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `data`     | `NodeData[]`                 | —                                 | Flat array. Every item is `{ id, parentId?, ...yours }`; an unresolvable `parentId` makes a root and emits a `warning`.                |
| `nodeSize` | `Size \| (item, at) => Size` | `{ w: 180, h: 64 }`               | The box each node occupies. Declared, never measured — see [Sizing](/guide/sizing). Exported as `DEFAULT_NODE_SIZE`.                   |
| `label`    | `(item, at) => string`       | `name` → `label` → `title` → `id` | The text the **canvas** draws inside a node, independent of whatever your card renders. Return `''` for a node that should stay blank. |

## Layout

The shape the tree is drawn in, and the knobs that tune it. All of these can
also be changed after construction with
[`setLayoutOptions`](/api/chart#layout) — see [Layouts](/guide/layouts) for
what each shape is for.

| Option               | Type                                                     | Default            |                                                                                                                                                                                                        |
| -------------------- | -------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `layout`             | `'tidy' \| 'file' \| 'sunburst'`                         | `'tidy'`           | Which shape. `tidy` is the tiered chart; `file` indented rows; `sunburst` nested arcs.                                                                                                                 |
| `edgeStyle`          | `'tiered' \| 'folder' \| 'spoke' \| 'bezier' \| 'none'`  | per-layout         | The line drawn between a parent and a child, overriding the one the layout would pick — see [Choosing the connector](#choosing-the-connector).                                                         |
| `layoutStep`         | `number`                                                 | derived            | The per-level step, whose meaning is per-layout: the `file` indent, the `sunburst` ring size. Omitted, each layout derives one from your `nodeSize`.                                                   |
| `rowGap`             | `number`                                                 | `spacing.y`        | `file` only: the gap between consecutive rows.                                                                                                                                                         |
| `stack`              | `boolean \| number \| { columns?, rows? }`               | off                | `tidy`, top-down only: draws a team as short columns under its manager instead of one long row — see [Teams as columns](/guide/layouts#teams-as-columns).                                              |
| `group`              | `(item, at) => string \| GroupHead \| null \| undefined` | —                  | `tidy` only: a titled box round a branch, e.g. by department; `{ title, fill?, stroke?, titleColor? }` for its own colours — see [Group boxes](/guide/layouts#group-boxes). Read again on `refresh()`. |
| `maxRings`           | `number`                                                 | `3`                | `sunburst` only: how many rings are drawn around the centre. Deeper nodes are still there — drilling in reveals them.                                                                                  |
| `centre`             | `string \| null`                                         | `null`             | `sunburst` only: the id at the middle of the wheel. Changing it animates; see [`setCentre`](/api/chart#layout).                                                                                        |
| `colourBranches`     | `boolean`                                                | per-layout         | Fill nodes by which top-level branch they belong to, from `theme.palette`. On for `sunburst`, off elsewhere.                                                                                           |
| `orientation`        | `'tb' \| 'bt' \| 'lr' \| 'rl'`                           | `'tb'`             | Which way the tree grows. **`tidy` only** — a file list is a vertical list of rows whatever you set, and a wheel has no reading direction.                                                             |
| `rtl`                | `boolean`                                                | `false`            | Mirrors sibling order; the growth direction is unaffected.                                                                                                                                             |
| `spacing`            | `{ x?, y?: number }`                                     | `{ x: 16, y: 48 }` | Gaps between siblings and between levels, in world units.                                                                                                                                              |
| `collapsedByDefault` | `boolean \| (item, at) => boolean`                       | `false`            | Which nodes start closed. Often a question about depth — see [Where a node sits](#where-a-node-sits).                                                                                                  |

## Content

| Option          | Type                               | Default                       |                                                                                                                               |
| --------------- | ---------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `renderNode`    | `(element, context) => void`       | —                             | Draws your own card. See [Node content](/guide/node-content). Vue and React use the `#node` slot and the render prop instead. |
| `lodThresholds` | `{ block: number; label: number }` | `{ block: 0.25, label: 0.6 }` | The zoom levels at which the canvas switches between a plain shape, a labelled box, and overlay cards.                        |

## Appearance

| Option       | Type                        | Default                   |                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------ | --------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme`      | `Partial<Theme>`            | —                         | Colours and weights the canvas draws with. See [Theme](/api/theme).                                                                                                                                                                                                                                                                                                                                                                                                        |
| `minimap`    | `boolean \| MinimapOptions` | `false`                   | `{ position, width, height, silhouetteColour, idleOpacity }`. `silhouetteColour` is the one piece your own CSS cannot restyle — set it for a dark host. `idleOpacity` fades it while the pointer is elsewhere.                                                                                                                                                                                                                                                             |
| `zoomLimits` | `{ minK, maxK: number }`    | `{ minK: 0.05, maxK: 4 }` | The floor is lowered automatically — never raised — when the tree is wider than the viewport, so `fit()` can always show everything.                                                                                                                                                                                                                                                                                                                                       |
| `lockPan`    | `boolean`                   | `false`                   | Holds the chart centred and refuses to pan; zoom still works, anchored on the middle of the viewport rather than the pointer. For a diagram that IS its bounds — a sunburst — where a pan can only take a disc that was fully on screen off the side of it. Usually set with a `zoomLimits` floor.                                                                                                                                                                         |
| `scroll`     | `boolean`                   | `false`                   | Reads the chart as a scrolling list: zoom held at 1:1, the content kept inside the box, the wheel and trackpad scrolling instead of zooming, and a scrollbar on the right once it runs past the bottom. For the `file` layout above all. A wheel turned at the end of the list goes on to the page. `zoomLimits` are ignored while it is on, and `fit()` scrolls to the top.                                                                                               |
| `weight`     | `(item) => number`          | —                         | What a node is worth, for the layouts that divide a fixed extent between siblings — the sunburst today. Read on the **leaves**; a parent's share is the sum of what is under it. Zero, negative and non-finite all count as zero — there is no per-leaf default of `1`, which would be an arbitrary quantity in somebody else's units. A tree where nothing is measured falls back to counting leaves. Turns a wheel of a file tree into a picture of where the disk went. |

## Behaviour

| Option              | Type                                          | Default  |                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | --------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxChildren`       | `number \| ((item) => number)`                | —        | How many children a node draws before the rest are rolled into one node saying how many it stands for. Per parent. See [Very wide levels](/guide/wide-levels).                                                                                                                                                                               |
| `pinChildren`       | `(item, at) => boolean`                       | —        | Children shown whatever the cap says — your working set. Pins precede the budget rather than being part of it.                                                                                                                                                                                                                               |
| `mayHaveChildren`   | `(item, at) => boolean`                       | —        | Whether a node has children, whether or not they are in `data` yet. Only consulted for nodes with none; ignored without `loadChildren`. See [Children on demand](/guide/children-on-demand).                                                                                                                                                 |
| `loadChildren`      | `(item) => NodeData[] \| Promise<NodeData[]>` | —        | Fetches one node's children the first time it is opened. The chart keeps what you return.                                                                                                                                                                                                                                                    |
| `dragAndDrop`       | `boolean \| 'hold'`                           | `false`  | Dragging a node — or the whole selection, if it is in one — onto a new parent, between two siblings, or into a group's box. `'hold'` asks for a press held still first, by mouse or finger, so a plain drag pans. Reported through [`nodeDrop`](/api/events) before it is applied. See [Drag and drop](/guide/drag-and-drop).                |
| `dragHandle`        | `string`                                      | —        | A CSS selector for the part of your card that picks the node up, such as `'.grip'`. A drag from the rest of the card pans. Omitted, the whole card does. See [By a handle](/guide/drag-and-drop#by-a-handle).                                                                                                                                |
| `canMove`           | `(event) => boolean`                          | —        | Your rule on whether a move is allowed — asked during the drag, at the drop, and by `move()`. See [A rule of your own](/api/chart#a-rule-of-your-own).                                                                                                                                                                                       |
| `history`           | `number \| false`                             | `100`    | How many edits `undo` can walk back. `false` turns it off, for an app with its own undo stack. See [Undo, redo](/api/chart#undo-redo-and-what-to-save).                                                                                                                                                                                      |
| `keyboardEditing`   | `boolean`                                     | `false`  | Reorder, indent, outdent and delete the focused node from the keyboard. See [Without a pointer](/api/chart#without-a-pointer).                                                                                                                                                                                                               |
| `edgeFlow`          | `(parent, child) => boolean`                  | —        | Which connectors are drawn as a travelling dash. **Keeps the chart redrawing** — see [Edges that flow](#edges-that-flow).                                                                                                                                                                                                                    |
| `links`             | `Link[]`                                      | —        | Lines between nodes that are not parent and child — a dotted-line report, a matrix relationship. Drawn over the layout, never part of it. See [Links across the tree](#links-across-the-tree).                                                                                                                                               |
| `selection`         | `boolean`                                     | `false`  | Selecting nodes with the pointer — click, ctrl/cmd-click, shift-click, shift-drag for a box, alt-drag for a lasso. From the keyboard, `Shift` + `Space` on the focused node. `select()` and `selectionChange` work either way.                                                                                                               |
| `keyboard`          | `boolean`                                     | `true`   | Camera control from the keyboard, and the tab stop that makes the chart reachable at all — see [Navigating](/guide/navigating#keyboard).                                                                                                                                                                                                     |
| `ariaLabel`         | `string`                                      | `'Tree'` | What a screen reader calls the chart. Say what it is a chart of, in your page's language.                                                                                                                                                                                                                                                    |
| `animate`           | `boolean`                                     | `true`   | Every animation this layer starts on its own: the expand/collapse transition, camera eases, kinetic panning. `prefers-reduced-motion: reduce` forces it off regardless.                                                                                                                                                                      |
| `autoPanOnToggle`   | `boolean`                                     | `true`   | Keeps the toggled node pinned on screen while the layout moves around it.                                                                                                                                                                                                                                                                    |
| `ring`              | `boolean`                                     | `true`   | The one-shot confirmation flash after a single-node toggle.                                                                                                                                                                                                                                                                                  |
| `toggleOnNodeClick` | `boolean`                                     | `false`  | Tapping a node's body expands or collapses it. For cards with no room for a toggle button.                                                                                                                                                                                                                                                   |
| `cardPreview`       | `'hover' \| 'click' \| 'both'`                | —        | While the chart is zoomed out past its cards, shows the full card of the node pointed at or clicked. See [A card when zoomed out](/guide/node-content#a-card-when-zoomed-out).                                                                                                                                                               |
| `worker`            | `boolean`                                     | `true`   | Renders in a Web Worker. Falls back to the main thread on its own — a CSP that blocks workers, a script that does not load, a canvas whose context was already taken — with a warning, never a failure. Scripts on another origin than the page (a dev server, a CDN) are fine, given CORS headers and, with a CSP, `blob:` in `worker-src`. |

## Choosing the connector

Each layout comes with the line that reads correctly on it: an org chart's
elbow, a file list's guide line down the gutter, nothing between a sunburst's
arcs. `edgeStyle`
overrides that when your chart wants a different answer.

```ts
createKlad(el, { data, edgeStyle: 'spoke' }) // tidy, but straight lines
createKlad(el, { data, edgeStyle: 'none' }) // no connectors at all
```

|            |                                                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| `'tiered'` | Down, across, down — the org chart elbow. The default everywhere except `file` and `sunburst`.                        |
| `'folder'` | A guide line down the indent gutter. What `file` uses. On a chart growing `'lr'` or `'rl'` it is drawn as `'tiered'`. |
| `'spoke'`  | Straight, centre to centre. No layout picks it on its own.                                                            |
| `'bezier'` | The same two ends as `'tiered'`, curved instead of bent. No layout picks it on its own.                               |
| `'none'`   | Nothing is drawn between nodes. What `sunburst` uses, since its arcs already touch.                                   |

Leaving it out is right almost every time — a folder guide line on a tiered
chart is not a style choice, it is a mistake. Reach for it when your own cards
already carry the structure and the lines are noise, or when a wide tidy tree
reads better with straight lines than with elbows.

`'none'` is also the cheapest: the engine skips building the edge index and its
quadtree entirely rather than building one for the renderer to ignore.

**One thing it does not take away.** On a tiered chart the "there is more
inside" mark — the short stub and dot below a collapsed node — stays whatever
style you choose, because a branch still continues there whether or not a line
is drawn to it, and at the zoom where the cards and their toggles are gone it
is the only thing that says so. The exception is `'folder'`, which drops it on
purpose: a file row has a chevron beside its name, and a stub underneath would
say the same thing twice.

## Edges that flow

```ts
createKlad(el, {
  data,
  edgeFlow: (parent, child) => child.status === 'active',
})
```

A travelling dash, for a branch that is live — a flow, a dependency, a route
that is carrying something. Asked once per node whenever the data changes,
never per frame. An edge is named by its **child**, since every node has
exactly one parent.

**It keeps the chart drawing, and that is the point of it being a predicate.**
Everything else here renders only when something changes; an idle chart costs
nothing at all. A travelling dash has to advance every frame, so for as long as
one marked edge is in the visible tree the loop keeps going. Marking one branch
is cheap. Marking everything is a decision about somebody's battery — so the
option asks you which, rather than offering a switch.

Collapse a branch and its edges stop counting: out of the visible tree is out of
the animation. So does zooming out — past the `block` threshold (see
`lodThresholds`) a connector is a couple of pixels wide, the dash is smaller
than one, and dashed stroking is not free. There they are drawn as ordinary
lines and the chart goes still. It also goes still while the chart is scrolled
out of view.

Measured on 20,000 nodes with **every** edge flowing, which is not a sensible
setting: 19 frames in 400ms close up, and 0 zoomed out.

Colour, weight, dash pattern and speed are [theme](/api/theme) tokens —
`edgeFlowStroke`, `edgeFlowWidth`, `edgeFlowDash`, `edgeFlowSpeed`. The dash is
in screen pixels and does not scale with zoom, so it stays legible exactly when
the chart gets busy enough to need it.

Exports draw these as ordinary connectors. A dash frozen mid-travel in a PNG is
just an odd-looking gap.

**Reduced motion is yours to honour**, not the chart's to assume: whether a
flow still means anything standing still depends on what you are using it for.
Read the media query and drop the predicate.

```ts
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
createKlad(el, { data, ...(still ? {} : { edgeFlow: isLive }) })
```

## Links across the tree

```ts
createKlad(el, {
  data,
  links: [
    { from: 'ana', to: 'raj', label: 'Dotted line', arrow: 'end' }, // Ana also reports to Raj
    { from: 'design', to: 'platform', color: '#14b8a6' },
  ],
})
```

A tree gives every node one parent, and most organisations have a second line
somewhere: a dotted-line report, someone on loan to another team, a project
that draws from two departments. `links` draws those as dashed lines laid over
the chart, routed the way the tree's own connectors are.

**They take no part in the layout.** Every node is still placed by its one
parent; a link only says that two of them are related. That is what keeps this
an option rather than a different kind of chart — a graph where a node has two
parents that both decide where it goes is the subject of
[2.0](/roadmap).

**An end that is not on screen moves to its branch.** Collapse the team a link
leads into, and the link is drawn to the team; open it again and it goes back
to the person. The same holds for a node behind a `maxChildren` cap or outside
a filter. That end is marked with a small open ring instead of an arrowhead,
so the link does not read as ending at the team itself: the person it means
is inside it. A link whose two ends fold into the same node is not drawn, and
neither is one with an end outside an [isolated](/api/chart) branch.

**An id that is not in the tree is skipped**, quietly. With `loadChildren`
that includes a node that has not been fetched yet: the link appears once its
branch has been opened.

**A link runs between the rows, not through them.** On a chart of rows it
leaves a box off the middle (the middle is where the tree's own connector
attaches), turns into the gap between the rows and runs along it, clear of the
tree's crossbars, then turns into the other box — a dotted-line report as a
printed org chart draws one. Two nodes in the same row are bridged through the
gap above it, and two links through the same gap take separate lanes. In a
[`file`](/guide/layouts) list a link is a bracket out past the rows' right
edge; on a `sunburst`, which has no rows, it is an arc.
Between the same pair, one link each way draws as two paths rather than one.

**A link can say what it is, and which way it points.**

| Field   | Type                                   | Default            | Description                                                                                                                  |
| ------- | -------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `from`  | `string`                               | —                  | One end's id.                                                                                                                |
| `to`    | `string`                               | —                  | The other end's id.                                                                                                          |
| `label` | `string`                               | —                  | Text on the link's middle, on a small pill, in the theme's `linkLabelFont`. Shown from the zoom at which node labels appear. |
| `arrow` | `'none' \| 'start' \| 'end' \| 'both'` | `'none'`           | Arrowheads: `'end'` points at `to`, `'start'` at `from`. They keep their size at any zoom, like the line's width and dash.   |
| `color` | `string`                               | theme `linkStroke` | This link's own colour, any CSS colour: its line, arrowheads, the ring on a hidden end and its label's outline.              |

Colour, weight, dash and label font are [theme](/api/theme) tokens —
`linkStroke`, `linkWidth`, `linkDash`, `linkLabelFont` — and an empty
`linkDash` draws them solid. Links are drawn over
the node shapes and under their labels; over your own [cards](/guide/node-content),
they run underneath, from edge to edge. SVG and PNG exports include them.

**Collapsed branches don't stack copies.** When closing branches lands
several links on the same two cards, they are drawn as one: its label names
each of theirs once, with a count where several share one
(`Mentor ×2 · On loan`), its colour is theirs if they all agree, and it has no
arrowheads, since they need not point the same way. Open a branch and they come
apart again. Links whose two ends are both on screen are never merged.

A label shrinks with the chart when you zoom out and is left out once it is too
small to read, or would land on another label. When its spot goes off the
screen it sticks to the edge, just inside the arrow there, and slides along
the link as you pan. Where a link or connector
runs off the screen with its end out of sight, a small arrow at that edge
points at where the end is, turning as you pan past it (theme
`offscreenArrows`).

**`linkHover: true`** makes the links of the card under the pointer stand out
while every other link fades — for a busy chart where it is hard to tell whose
line is whose. Off by default. A card with no links fades nothing.

Change them with `update()` like any other option.

## Where a node sits

Every per-node option gets a second argument saying where in the tree the node
is:

```ts
createKlad(el, {
  data,
  collapsedByDefault: (item, at) => at.depth > 2,
})
```

```ts
interface NodePlace {
  depth: number // distance from a root; a root is 0
  index: number // its slot among its own siblings, in data order
  siblings: number // how many siblings it has, counting itself
  parent: NodeData | null // the parent's data, or null for a root
}
```

`nodeSize`, `label`, `collapsedByDefault`, `mayHaveChildren` and `pinChildren`
all receive it.

A flat `{ id, parentId }` array does not say what depth anything is at, so the
alternative was walking parent links yourself — once per node, per data change.
And the option that most often wants depth is the one you could not answer
anyway: `collapsedByDefault` runs against rows that may have arrived from
[`loadChildren`](/guide/children-on-demand), which are in no array you hold.

Every field is about the node's place in your **data**, not on screen. Depth is
the same whether the chart is drawn tiered, indented or as a wheel, and it does
not change when a branch is collapsed or a filter hides its siblings — an
option that answered differently once something was folded away would give a
different result the moment you unfolded it.

## Types

```ts
type NodeData = { id: string; parentId?: string | null; [key: string]: unknown }
type Size = { w: number; h: number }
type Orientation = 'tb' | 'bt' | 'lr' | 'rl'
type Camera = { x: number; y: number; k: number }
```

`NodeData`, `NodePlace`, `Size`, `Orientation`, `Camera`, `Bounds`, `Theme`,
`LodThresholds`, `ZoomLimits` and `Warning` are all re-exported from the
binding you installed — you never have to reach past it into the core to name
something it already hands you.
