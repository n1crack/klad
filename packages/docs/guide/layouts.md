---
title: Layouts
description: Three shapes off one flat array — tiered, indented file rows and a drillable sunburst — and how to tune and switch between them.
---

<script setup>
import { withBase } from 'vitepress'
// Busts the frame's cached playground HTML on every playground build: see
// `playgroundBuild` in .vitepress/config.ts.
const playgroundBuild = __PLAYGROUND_BUILD__
</script>

# Layouts

A tree is a tree. What changes between an org chart, a file explorer and a
disk-usage wheel is not the data — it is the shape you draw it in. So `layout`
is an option, and the same `{ id, parentId }` array feeds all three.

```ts
createKlad(host, { data, layout: 'sunburst' })
```

|            | For                                                              | Grows            |
| ---------- | ---------------------------------------------------------------- | ---------------- |
| `tidy`     | Org charts, decision trees, anything read top-down. The default. | Wide, fast       |
| `file`     | File explorers, outlines, long lists of nested things.           | Down only        |
| `sunburst` | Proportions: what a branch holds relative to its siblings.       | Outward, bounded |

## tidy

The tiered chart: parents above children, siblings side by side, orthogonal
connectors. The only layout `orientation` applies to — `'tb' | 'bt' | 'lr' |
'rl'`, plus `rtl` to mirror sibling order.

Its width grows with the widest level, which for a real org chart is usually
the bottom one. A few hundred nodes is already thousands of pixels across, so
pair it with the minimap and `fitSubtree`.

### Teams as columns

That bottom level is mostly people with nobody under them, and a printed org
chart does not draw them in a row: it lists each team in a column or two under
its manager, with a guide line down the side. `stack` does the same.

```ts
createKlad(host, { data, stack: true }) // up to 3 columns of up to 6
createKlad(host, { data, stack: 2 }) // up to 2 columns
createKlad(host, { data, stack: { columns: 4, rows: 8 } })
```

<div class="demo-frame">
  <iframe :src="withBase(`/playground/?example=team-columns&embed=1&v=${playgroundBuild}`)" title="An org chart whose teams are listed in columns under their managers" loading="lazy" />
</div>

- **Who stacks** is decided for you: a node whose children are mostly leaves —
  no children of their own, and none still to load. A director whose reports
  are managers keeps the usual row, so the upper levels read exactly as
  before. The rule reads the whole tree, not what is open, so opening and
  closing never turns a column back into a row.
- **How many columns**: as few as the team needs. With six rows, four people
  are one column, eleven are 6 + 5, twenty are 7 + 7 + 6 — filled downward,
  then across.
- **Someone in a column with a team of their own** lists it under themselves
  when opened, indented, in the same column. The column grows longer and the
  order around it stays put; a column to its right moves over by one indent.
- **Roots** are laid out as always, side by side, each with its own columns.

The spacing follows `spacing`: the gap between cards in a column is
three-quarters of `spacing.x`, so a tighter chart gets tighter columns. Drag
and drop treats a column like a list — the top and bottom edges of a card mean
"before" and "after". A [link](/api/options#links-across-the-tree) to a card
in a column reaches it from the side, so it never runs through the cards above
and below. Off by default, and off it changes nothing. Other orientations
ignore it, as do `file` and `sunburst`.

### Team boxes

`teamBoxes` puts a box behind each team — a manager and the people under them —
so a team reads as one group at a glance. It works with or without `stack`.

```ts
createKlad(host, { data, teamBoxes: true })
createKlad(host, { data, teamBoxes: true, stack: true }) // boxed columns
```

<div class="demo-frame">
  <iframe :src="withBase(`/playground/?example=team-boxes&embed=1&v=${playgroundBuild}`)" title="An org chart with a box behind each team" loading="lazy" />
</div>

- **Which teams**: a manager whose people on screen have nobody open under
  them, or with `stack`, a column's manager and everyone in the column — the
  guide line included. A manager of managers gets no box of their own; the
  teams under them do. Open someone in a team and the box moves down to their
  own people.
- **The shape** follows the cards: the manager's card joined to the band their
  people sit in, so a closed card packed in beside the manager stays outside.
- **Room**: the cards across a row move 16 units further apart while it is on,
  so neighbouring boxes keep `spacing.x` between them.

The box is filled with the theme's [`teamFill`](/api/theme#team-boxes),
translucent by default so it tints the page behind the chart. It is in the SVG
and PNG exports too. `tidy` only.

### Group boxes

`group` draws a titled box round a branch — a department, say. Return a title
for each node, or nothing:

```ts
createKlad(host, { data, group: (item) => item.department })
```

<div class="demo-frame">
  <iframe :src="withBase(`/playground/?example=department-boxes&embed=1&v=${playgroundBuild}`)" title="An org chart with a titled box round each department" loading="lazy" />
</div>

- **Where a box starts**: at a node whose title is a non-empty string and not
  the title of the box its manager is in. The box holds that node and everyone
  under it, so a report with the same department — or none — stays in its
  manager's box.
- **Nesting**: a different title under a box starts a box of its own, inside.
  Each group is laid out as one block, so boxes never overlap and every title
  has its strip across the top.
- **Connectors** into a group end at its box, so no line crosses a title.
- **Closed**, a group is its head's card in a box with the title; it opens and
  closes with the cards.
- **The title stays on screen** while any of its box does: scroll its strip
  above the view and it sticks to the top, inside the box, on a small chip over
  the cards — HTML cards from `renderNode` included — until the box's bottom
  takes it away. A title inside a stuck one stacks under it, and one whose box
  runs off the side slides along to stay in view.

Colours and font come from the theme's
[group tokens](/api/theme#group-boxes). For a box in colours of its own,
return `{ title, fill, stroke, titleColor }` instead of the title — any CSS
colour, `rgba` or eight-digit hex for a see-through one; a field left out is
the theme's:

```ts
createKlad(host, {
  data,
  group: (item) => ({
    title: item.department,
    fill: 'rgba(37, 99, 235, 0.08)',
    stroke: 'rgba(37, 99, 235, 0.35)',
  }),
})
```

Only the title decides where a box starts. The boxes are in the SVG and PNG
exports too. `group` is read again on `refresh()`, like `label`. `tidy` only;
every orientation.

## file

One indented row per node, with folder guide lines down the indent gutter.

This is the one layout whose width does **not** explode as the tree grows: a
thousand siblings cost a thousand rows, not a thousand columns. If you are
showing something genuinely large and mostly-collapsed, this is the shape that
stays usable.

```ts
createKlad(host, {
  data,
  layout: 'file',
  layoutStep: 18, // indent per level
  rowGap: 2, // between rows
  nodeSize: { w: 340, h: 30 },
  toggleOnNodeClick: true,
})
```

A row is your own DOM (see [Node content](/guide/node-content)); what the
canvas contributes underneath is the guide lines, which is the part a DOM row
cannot do without an element per line. Most file lists want
`theme: { nodeFill: 'transparent', nodeStroke: 'transparent' }` so there is no
box behind the row, and `label: () => ''` so the canvas does not draw a second
copy of the name.

::: tip Aligning a trailing column
Rows all keep their declared width, so a size or count column staircases to the
right as the indent deepens. Shrink each row by its own indent to land them on
a common right edge — with a floor, or a deep tree eventually reaches zero:

```ts
nodeSize: (item) => ({ w: Math.max(190, 340 - depthOf(item) * 18), h: 30 })
```

:::

## sunburst

The tree as a wheel of nested arc segments. Each is sized by its share of the
circle by leaf count, so a parent's arc spans exactly the union of its
children's — the containment you would read down a file tree, read outward
around the circle instead.

### Sizing by what things weigh

By leaf count, a 1 KB config file and a 480 KB bundle take the same slice — a
picture of the directory listing rather than of the disk. `weight` says what a
node is worth:

```ts
createKlad(host, { data, layout: 'sunburst', weight: (item) => Number(item.sizeKb ?? 0) })
```

Read on the **leaves**; a parent's share is the sum of what is under it
whatever the function returns for the parent itself, because that is the only
definition under which a ring stays the exact union of the ring outside it.
Zero and non-finite both count as zero, and a tree where nothing is worth
anything falls back to counting.

Once width means size, the tail is unreadable: dozens of siblings too small to
see, each with a sliver nobody can point at. Cap on significance rather than on
count —

```ts
maxChildren: 0,
pinChildren: (item, at) => Number(item.sizeKb ?? 0) / Number(at.parent?.sizeKb ?? 1) >= 0.02,
```

— and everything below the threshold rolls into the single aggregate node
described in [Very wide levels](/guide/wide-levels). `chart.api.overflow(id)`
says what one stands for, which is how a canvas-only chart answers "what is
inside this +42" without a card to read it from.

Labels are laid on the segments themselves: along the ring where there is room,
outward along the ray where there is not, and skipped where neither fits.
Nothing is ever drawn clipped.

### Drilling in

```ts
chart.api.setCentre('src/lib') // and `null` to come back to the root
```

The chosen branch widens to the full circle and travels inward while everything
outside it closes at the seam. The camera does not move, because a wheel's frame
does not depend on what is at its centre.

Wire it from `nodeClick`, and make the hub mean "go up":

```ts
chart.on('nodeClick', ({ id }) => {
  const centre = chart.api.getCentre()
  chart.api.setCentre(id === centre ? parentOf(id) : id)
})
```

`getCentre()` plus each node's ancestors is enough for a breadcrumb.

`maxRings` (default 3) sets how many rings are drawn around the centre. Deeper
nodes are still in the tree — drilling in reveals them — which is also what
keeps a very large tree cheap here: the ring window bounds what is painted
regardless of how many nodes there are.

### Colour

On by default, from `theme.palette` — a sunburst's segments have neither
position nor connectors to carry structure, so hue does it. A node takes its
**top-level ancestor's** slot, so a branch keeps its colour as you drill, and
depth steps that hue lighter. See [Theme](/api/theme#branch-colour).

## Changing shape at runtime

`setLayoutOptions` relayouts without replacing the data, so open state and the
camera survive it:

```ts
chart.api.setLayoutOptions({ layout: 'sunburst' })
chart.api.setLayoutOptions({ layoutStep: value }, { fit: true })
```

The alternative — `update(data, options)` — resets every node's open state,
which makes it useless behind a slider. Pass `{ fit: true }` when a drag ends
to settle the view; every one of these knobs changes how big the drawing is.

## Hidden children

A sunburst segment is a slice of a ring — it has no room for a `+`. So a node
whose children are all off screen gets a mark instead: an arc just inside the
segment's outer edge.

It covers both reasons children can be missing — the branch is closed, or they
fell outside `maxRings` — because those are the same question to whoever is
looking at it.
