---
title: Tree view component for large hierarchies
description: 'A fast tree view for Vue 3, React and JavaScript: file-explorer rows with indent guides, expand and collapse, keyboard navigation, lazy-loaded children and drag and drop, for trees with tens of thousands of nodes.'
---

# Tree view component for large hierarchies

A tree view with two hundred rows can be a nested `<ul>`. At twenty thousand the
browser spends its time on elements nobody is looking at. Klad's `file` layout
draws the indent guides on a canvas and creates your row component only for what
is on screen.

<Demo example="file-tree" title="A source tree as indented file-explorer rows" :height="480" />

```ts
import { createKlad } from '@klad/core'

createKlad(document.getElementById('tree')!, {
  data: [
    { id: 'src', name: 'src' },
    { id: 'src/app.ts', parentId: 'src', name: 'app.ts' },
    { id: 'src/lib', parentId: 'src', name: 'lib' },
    { id: 'src/lib/util.ts', parentId: 'src/lib', name: 'util.ts' },
  ],
  layout: 'file',
  layoutStep: 18, // indent per level
  rowGap: 2,
  nodeSize: { w: 340, h: 30 },
  toggleOnNodeClick: true,
  scroll: true,
})
```

`scroll: true` makes it behave like a list: rows stay at their real size, the
wheel moves down them, and at the last row the page takes over. The row itself,
with its icon, checkbox or size column, is
[your own component](/guide/node-content).

## A folder you haven't read yet

A file server or a bucket won't hand over the whole tree. Here the page starts
with four rows, and each folder is requested when you open it. Some come back
empty, which happens when you can only guess whether a folder has anything in
it.

<Demo example="lazy" title="A folder tree that fetches each folder as it is opened" :height="480" />

```ts
mayHaveChildren: (entry) => entry.kind === 'folder',
loadChildren: (entry) => fetch(`/api/ls?path=${entry.id}`).then((r) => r.json()),
```

Failed requests and reloading are covered in
[Children on demand](/guide/children-on-demand).

## Which folder is the big one?

Same files, one option changed. A slice is as wide as the folder is large, and
anything too small to see is rolled up until you click it.

<Demo example="sunburst" title="The same source tree as a wheel, each slice as wide as its size" :height="540" />

```ts
chart.api.setLayoutOptions({ layout: 'sunburst' })
```

Pass `weight: (file) => file.bytes` when you create the chart, so it knows what
a file is worth. See [Sunburst](/guide/layouts#sunburst).

## Working without a mouse

Behind the canvas there is a real tree for screen readers and the keyboard: up
and down move between rows, right opens one, left closes it. With `keyboardEditing: true`,
Alt and the arrow keys move a row up, down, in or out. The full list is under
[Keyboard](/guide/navigating#keyboard).

For rows that people rename, sort and move around, see
[Nested category tree](/category-tree).
