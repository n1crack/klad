---
title: Nested category tree for Vue, React and JavaScript
description: 'Render and edit nested categories, such as product categories, menus and taxonomies, straight from a parent_id table. Drag and drop to reorder, lazy-load subcategories, and filter, in Vue, React or plain JavaScript.'
---

# Nested category tree

Product categories usually live in a table with a `parent_id` column. So do
menus, help-centre topics and charts of accounts. Klad takes those rows as they
are and gives the person who maintains them a list they can open, search and
rearrange.

<Demo example="catalogue" title="Shop categories as an indented list with product counts" :height="480" />

Only the first two levels were on the page when it loaded. Open _Cookware_ or
_Bulbs_ and the rest is fetched.

## From the table to the tree

```sql
SELECT c.id, c.parent_id, c.name,
       EXISTS (SELECT 1 FROM categories s WHERE s.parent_id = c.id) AS has_children
FROM categories c;
```

```ts
import { createKlad } from '@klad/core'

const toNode = (row: CategoryRow) => ({
  ...row,
  id: String(row.id),
  parentId: row.parent_id == null ? null : String(row.parent_id),
})

const chart = createKlad(document.getElementById('categories')!, {
  data: rows.map(toNode),
  layout: 'file',
  nodeSize: { w: 320, h: 30 },
  toggleOnNodeClick: true,
  scroll: true,
  dragAndDrop: true,
})
```

A category with no parent is a root, and there can be as many as you have
departments in the shop. Siblings keep the order of the rows, so sort them in
SQL.

## Moving _Knives_ into _Garden_

Drop a category on another to put it inside, or between two to change the
order. `nodeDrop` fires before anything moves, which leaves time to ask the
server:

```ts
chart.on('nodeDrop', async (event) => {
  event.preventDefault()
  const response = await fetch('/api/categories/move', {
    method: 'POST',
    body: JSON.stringify({ ids: event.ids, parentId: event.parentId, index: event.index }),
  })
  if (response.ok) chart.api.move(event.ids, event.parentId, event.index)
})
```

_Garden_ can't be dropped into _Garden / Tools_: the chart refuses a move that
would make a category its own ancestor. Modes, keyboard moves and moving
several at once are in [Drag and drop](/guide/drag-and-drop).

## Fetching a branch when it is opened

```ts
mayHaveChildren: (row) => row.has_children,
loadChildren: (row) =>
  fetch(`/api/categories/${row.id}/children`)
    .then((r) => r.json())
    .then((children) => children.map(toNode)),
```

The arrow shows on every category that says it has children. The first click
fetches them; after that they are kept. See
[Children on demand](/guide/children-on-demand).

## Is this product under _Kitchen_?

With a parent column that question is a walk up the tree. The chart numbers
every node on the way in and again on the way out, so a category contains
another when its pair of numbers surrounds the other's. The pairs are printed on
these cards:

<Demo example="bounds" title="A tree whose cards show their nested set bounds" :height="440" />

```ts
const kitchen = chart.api.stats('kitchen')!
const pans = chart.api.stats('frying-pans')!

kitchen.lft < pans.lft && pans.rgt < kitchen.rgt // true
```

If your database uses nested sets, these are the `lft` and `rgt` columns.

## Where the products are

The same rows drawn as a wheel show which categories carry the shop and which
hold four products. Set `layout: 'sunburst'` and say what a category weighs:

```ts
layout: 'sunburst',
weight: (category) => category.products,
```

There is a live wheel, with folder sizes instead of products, under
[Sunburst](/guide/layouts#sunburst).
