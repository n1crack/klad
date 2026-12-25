---
title: Org chart library for Vue, React and JavaScript
description: 'An interactive org chart (organizational chart) component for Vue 3, React and plain JavaScript: department boxes, dotted-line reports, drag-and-drop reorganizations with undo, and levels of hundreds of people.'
---

# Org chart library for Vue, React and JavaScript

Drawing boxes with lines between them is the easy part of an org chart. The
trouble starts with the person who has two managers, the store network with 110
people on one level, and the reorganization that has to be tried out before
anyone hears about it. This page is about those.

<Demo example="company" title="An org chart of a thirty-person company with buttons for departments, dotted lines, team columns and direction" :height="560" />

It runs on the list you already have. Each row is a person, with the `id` of
whoever they report to:

```ts
import { createKlad } from '@klad/core'

const chart = createKlad(document.getElementById('chart')!, {
  data: [
    { id: 'maya', name: 'Maya Okafor', title: 'Chief Executive' },
    { id: 'kenji', parentId: 'maya', name: 'Kenji Tanaka', title: 'VP Engineering' },
    { id: 'lena', parentId: 'kenji', name: 'Lena Novak', title: 'Platform Lead' },
  ],
  nodeSize: { w: 180, h: 64 },
})
```

In Vue and React the same options go to a `<Klad>` component, and the card is a
slot or a render prop. [Getting started](/guide/getting-started) has all three.

## Trying out a reorganization

Drag somebody onto a new manager and their whole team goes along. The rule
about who may move where is yours, and it is asked while the card is still in
the air, so a forbidden target turns red before the drop.

In this chart people can only move within their own department. Drag someone
across and watch it refuse; then make a few legal moves and press **Send**.

<Demo example="editing" title="An org chart with buttons to add, remove, undo and send changes" :height="520" />

```ts
createKlad(el, {
  data,
  dragAndDrop: true,
  keyboardEditing: true,
  canMove: ({ items, parentId }) => items.every((person) => person.department === departmentOf(parentId)),
})

chart.api.undo()
chart.api.changes() // what to save
```

`keyboardEditing` does the same from the keyboard: Alt with the arrow keys moves
the focused person. When someone else's edit arrives from the server,
`reconcile(data)` takes it in without folding up what you had open.
To let a card be picked up only by a handle on it, set
[`dragHandle`](/guide/drag-and-drop#by-a-handle).
More in [Drag and drop](/guide/drag-and-drop) and [Editing](/api/chart).

## People with two managers

Everyone sits under one manager, because that decides where the card goes. Any
other relationship is a link: a dotted-line report, a loan to another team, a
mentor. Point at Jonas to pick his out.

<Demo example="links" title="An org chart with labelled dotted lines between people in different departments" :height="480" />

```ts
links: [
  { from: 'jonas', to: 'lena', label: 'Dotted line', arrow: 'end' },
  { from: 'hana', to: 'lucas', label: 'Mentor', arrow: 'both' },
],
linkHover: true,
```

Close Jonas's team and his line moves to his manager, so the connection between
the two departments stays visible. See
[Links across the tree](/api/options#links-across-the-tree).

## A manager with 110 reports

`maxChildren` draws a few and folds the rest into one card. Open it and you get
a searchable list; whoever you tick stays on the chart, along with the way to
them.

<Demo example="wide" title="A level of 110 people showing three and a node that stands for the rest" :height="460" />

```ts
maxChildren: 3,
pinChildren: (person) => following.has(person.id),
```

If the whole team has to be visible, `stack: true` lists it in short columns
under the manager, the way a printed chart does. See
[Very wide levels](/guide/wide-levels) and
[Teams as columns](/guide/layouts#teams-as-columns).

## Where is Rossi?

There are two answers, and this chart of 600 people has both. **Filter** leaves
only the matches and the managers above them. **Find** removes nobody and takes
you from one match to the next, opening branches on the way.

<Demo example="filter" title="A 600-person org chart with a filter box and a find box" :height="480" />

```ts
chart.api.filter('rossi')
chart.api.filter(null) // everyone again, open and closed as before

chart.api.findNext('rossi')
chart.api.findNext()
```

See [Filtering](/guide/filtering) and [Navigating](/guide/navigating).

## Printing it

`chart.api.toSVG()` returns the chart as SVG, and there is a PNG version for
slides. Both can take the whole company or one branch. See
[Export](/api/chart#export).
