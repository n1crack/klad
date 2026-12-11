---
title: Roadmap
description: 'What has shipped and what is next: layouts, drag and drop, children on demand, filtering, your own layouts, editing with undo, and multi-parent graphs.'
---

# Roadmap

The plan, in order. No dates — each release ships when it is ready.

Klad is a tree engine. One canvas, one flat array of `{ id, parentId }`, and
whichever shape suits what you are showing — an org chart, a file explorer, a
taxonomy, a dependency tree. Everything below is about making that one engine
cover more of the ground trees actually occupy.

## 1.0 — released

```bash
npm install @klad/core    # or @klad/vue, @klad/react
```

Four orientations and RTL, drawn on a canvas in a Web Worker. Your own
components on the nodes. Expand and collapse, minimap, SVG and PNG export,
keyboard navigation, a screen-reader tree, per-node subtree counts, and
go-to-node with the route marked.

## 1.1 — released: navigating large charts

- **`fitSubtree(id)`** — frame one branch instead of the whole chart.
- **`isolate(id)`** — show one branch as if it were the whole chart.
- **`getView()` / `setView()`** — camera, open branches and highlight as one
  object. Put it in a URL.
- **Keyboard camera** — arrows pan, `+`/`-` zoom, `f` fits.
- **Selection** — click, ctrl-click, shift-click, box and lasso.

## 1.2 — released: layout is a choice

This is the release that made Klad a tree engine rather than an org chart
component. Layout is something you pick, not something the library assumes. `layout: 'file' | 'radial' | 'sunburst'`
alongside the tiered default, each with the connector style, label placement
and colour treatment that shape actually needs:

- **file** — the file-explorer shape, and the one layout whose width does not
  explode as a tree grows. Indented rows, folder guide lines down the gutter.
- **radial** — root at the centre, generations as rings, names turned to run
  along their own spoke. For trees that are wide and shallow.
- **sunburst** — the tree as a wheel of nested arc segments, coloured by
  branch from a validated categorical palette. Click a segment to drill into
  it: it widens to the full circle and travels inward while the rest closes at
  the seam, and the frame never moves.

Alongside them: `setLayoutOptions` for changing the shape and its tuning live,
a validated categorical palette with per-branch colouring, and a mark on any
node whose children are off screen.

## 1.3 — released: drag and drop

Drag a node, or a selection, onto a new parent — or onto the leading or
trailing quarter of one to drop it beside that node instead. Which axis those
bands run along is the layout's to answer, so a file list offers "between two
rows" and a wheel offers only "into".

A drop into the branch you are carrying is refused: a node cannot become its
own descendant. The move is reported through `nodeDrop` before anything
happens, and `preventDefault()` is how you veto one.

The keyboard has the same move — `m` to pick up, `m` again to drop, announced
through a live region, since a keyboard user gets no drop preview.

The whole visible tree is laid out again on a drop, not just the changed
branch. An earlier draft of this line promised the latter; it was wrong twice
over. `tidy` is a global algorithm whose contour threads run through the whole
forest, so "only the subtree that changed" is not generally correct — moving
one node changes sibling separation all the way up. And it would buy nothing
worth the risk: a full relayout of 20,000 nodes measures 2–12ms, once, and the
existing transition tweens the result for free.

## 1.4 — released: children on demand

A chart needed its whole tree up front, which ruled out the trees where the
shape matters most: a file system you cannot enumerate, a taxonomy behind an
API, an org of a hundred thousand people. Now `data` is only what you already
have.

- **`mayHaveChildren`** — a node with no children in `data` is otherwise
  indistinguishable from a leaf, so this is how you say there is more. "May" is
  the honest word: you are answering from a count, and a node that turns out to
  have none simply becomes a leaf.
- **`loadChildren`** — fetches one node's children the first time it is opened.
  The chart keeps what you return; your array stays as you gave it. The node
  opens when they arrive, and the layout settles around them rather than
  jumping.

Asked for once per node, whatever a viewer clicks. A rejection is a
`load-failed` warning and leaves the node unloaded, so the next click retries —
nothing retries on its own. `expandAll()` fetches nothing: "open everything" on
a tree of unknown size is a request nobody means to make.

This also closed the hole 1.3 left. A drag resting on a closed branch springs
it open, and now that includes one that has not been fetched — the children
arrive mid-gesture and the drop preview re-resolves against them.

## 1.5 — released: showing less of a large tree

Two ways a big tree stops being readable, and the numbers that make both cheap.

- **`filter(query)`** — reduce the chart to the nodes that match, keeping the
  ancestors that lead to them, so the result is a tree rather than a list and
  you can see where each hit lives. It opens what it needs to: a filter that
  found something and then left it behind a collapsed branch would be answering
  a different question.
- **`maxChildren` / `pinChildren`** — a level of four hundred draws a handful
  and rolls the rest into one node that says how many it stands for. The cap is
  the budget; the pins are which ones matter, because a cap on its own shows
  whichever children come first and that is nobody's handful. Nothing is thrown
  away — search finds what fell past it, `stats` counts it, and `focus` digs it
  back out.
- **`lft` / `rgt` on `stats(id)`** — nested-set bounds, computed by the same
  walk that already counts descendants. "Is this node inside that branch" stops
  being an ancestor walk of unbounded length and becomes a comparison. The
  classic interleaved numbering, so they can also go straight back to a
  database storing a hierarchy as nested sets.

Along the way a node leaving the chart stopped disappearing between one frame
and the next: it fades out now, the way an arriving one fades in.

## 1.6 — released: editing, and two things the chart knew but would not say

**Where a node sits.** `nodeSize`, `label`, `collapsedByDefault`,
`mayHaveChildren` and `pinChildren` were each handed the node's data and
nothing else, so none of them could answer a question about depth or about a
node's place among its siblings. A file list, which narrows every row by its
own indent, needs exactly that — and a row that arrived through `loadChildren`
is in no array you could have worked it out from. They all get a second
argument now.

**Which line joins a parent to a child.** Each layout still picks the one that
reads correctly on it, and that stays the default, because a folder guide line
on a tiered chart is a mistake rather than a taste. But `edgeStyle` is a
setting now, so a tidy tree can have straight lines and a chart whose own cards
carry the structure can have none at all.

**Editing.** `move`, `add` and `remove`, through the same door a drop already
used: the open branches survive by id, the camera holds still, and the
difference animates. There is no rename, and there cannot be — a node's text
comes from your `label` reading your own row, so the chart does not know which
field is the name. It owns the shape; you own the content.

- **`canMove`, asked while the pointer is still down.** Refusing in `nodeDrop`
  answers after the viewer has committed: the indicator said yes, then the node
  snaps back. This turns it red under the pointer instead — and binds the API
  too, because a rule only the pointer path honours is a hint.
- **Undo and redo.** A drag that restructures somebody's organisation with no
  way back is a frightening thing to hand a user. `history: false` turns it off
  for an app with its own stack; two stacks make Ctrl+Z a coin toss.
- **The changes, as data.** `changes()` says what has been done since the last
  save and `markSaved()` says it has gone. The log is the product and undo is
  the convenience, which is why the log still works with the history off.

**`reconcile(data)`.** A poll came back, a socket pushed, somebody else moved
something. `update` means "a different tree" and resets the expand state;
`reconcile` means "the same tree, later" and keeps it, along with the camera,
the selection, the filter and the caps you lifted. The difference animates
rather than blinking.

A layout function of your own was planned for this release and dropped. A
function cannot cross into a worker, so it would have meant giving up the
worker or turning the relayout path inside out, and nobody had asked for it.
The connector style was the half worth keeping.

## 1.7 — released: without a pointer, and the small things

Less was missing from keyboard editing than it first looked. A node could
already be moved: `m` picks it up, you navigate, `m` drops it, Escape puts it
back — through the same `nodeDrop` and the same `canMove` as a drag. What it
could not do was **reorder**, because dropping between two things means
pointing at a gap and a list of rows has no gap to point at. `Alt` with the
arrow keys sidesteps that: you do not indicate a position, you say "one up".
`Delete` removes a branch, and `Shift+Enter` asks for a sibling — only asks,
because a new node needs a row and the chart does not know what your rows look
like.

- **`findNext` / `findPrevious`** — walk the search results, bringing each on
  screen. `search` asks a question and changes nothing, `filter` changes what
  the chart is; this is the third thing and neither of those was it.
- **`leafCount` on `stats(id)`** — how many files are in this folder, as
  opposed to how many rows the branch occupies.
- **`viewChange`** — one event for the whole view, instead of subscribing to
  several and merging them back into the picture they came from.
- **`edit`** — every change to the shape, however it was made. A drag reports
  itself through `nodeDrop` and an API call is something you made yourself, but
  a viewer pressing `Alt+Up` restructures the tree with nobody else in the room.

Controlled state was considered for this release and deliberately not built.
Whether a branch is open is a fact about the screen rather than about your
data, and routing every toggle through your store would put a framework render
inside a 16ms interaction — worse, `loadChildren` makes opening a node
asynchronous and data-changing, so that round trip grows a second leg. The
chart keeps holding it and now says what it holds.

## 1.8 — released: edges worth looking at

A connector was a line and nothing else. The line held while adding to it is
the one already drawn around `edgeStyle`: **choosing among answers the chart
knows how to draw is a setting; handing over the drawing is a plugin.** So a
style and a predicate — not a renderer, and not an animation language.

- **`edgeStyle: 'bezier'`** — the same two ends the tiered elbow joins, with a
  curve in between instead of a right angle. It leaves the parent and enters
  the child square-on, so a run of siblings still reads as one fan rather than
  as lines pointing at each other. The one style no layout asks for, which is
  the point: every other value is some layout's own idea of a connector.
- **`edgeFlow`** — a travelling dash on the branches that are live, for a flow,
  a dependency, a route that is carrying something. A predicate rather than a
  switch, and deliberately so: everything else here draws only when something
  changes, while a travelling dash has to advance every frame. Marking one
  branch is cheap; marking everything is a decision about somebody's battery.

Zoomed out past the tier where a dash is smaller than the line carrying it,
flowing edges are drawn as ordinary connectors and the chart stops asking for
frames at all — the same rule the elbow radius already follows, for the same
reason. Exports draw them still, since a dash frozen mid-travel in a picture is
just an odd-looking gap.

The playground has a **Flowing edges** example, because an animated edge is the
sort of thing a screenshot cannot argue for.

## 1.10 — released: the toggle holds still

Opening or closing a node moved the camera. Not by design — a click that
drifted a pixel, a second click while the first was still animating, or a drag
that started during the transition each took the node you were watching off the
screen, and they compounded. The rule now is one sentence: **while a node is
opening or closing, that node stays where you clicked it**, and nothing — pan,
fling, a second click — outranks it.

- A click resolves against what is **on screen** rather than the layout the
  chart is heading for, so a card you aim at mid-animation is the card that
  toggles.
- Children caught mid-reveal or mid-collapse are carried at the size and place
  they were last drawn at, instead of snapping to full size or onto their
  parent's box.
- Children grow out of the tip below their own parent, at every depth.
- Siblings pack the same distance apart whichever one of them has children.
- The two animation phases overlap further, so an open reads as one move rather
  than two (450ms → 390ms).

1.9 carried no features: it repaired the published type declarations, and added
a check that reads them the way a consumer does.

## 1.11 — released: a chart you would put on a home page

Everything here is a token, and every one of them defaults to what the chart
already did. It is one release's worth of the difference between a diagram that
is correct and one somebody wants to look at.

- **`edgeBranchColours`** — a connector in the colour of the node it leads to,
  taken from that node's own fill rather than a branch base, so a branch reads
  as one family shading away from the root. One stroked path per colour.
- **`edgeHighlightGlow`** and **`edgeHighlightRecolours`** — a halo under the
  lit route, in screen pixels; and the choice not to repaint that route, for a
  chart whose connectors already say which branch they are. Lighting one now
  fades in and out rather than switching.
- **`gridDot`, `gridSpacing`, `gridDotSize`** — a dot grid, drawn on the canvas
  and not behind it, so it cannot lag a frame behind the diagram on a pan.
- **`nodeBranchColours`** and **`hiddenMark`** — two things to turn **off**,
  both for the same kind of chart: one whose nodes are its own DOM cards and
  which says "there is more inside" in its own way.

The playground's **Lit branches** example is built out of exactly these, and it
is the chart on this site's home page — live, not a picture. A hover there
lights the whole route back to the root.

## 1.12 — released: MIT

Klad is MIT-licensed from 1.12 on. Versions up to and including 1.11.2 were
AGPL-3.0-or-later with a commercial option. No source changed, so nothing a
consumer imports moves.

## 1.13 — released: a wheel in families of colour, and a list that scrolls

- **`paletteDrift`** — a branch's hue spreads across its children, and again,
  half as widely, at each level below. A sunburst where one branch holds most
  of the tree stopped being most of one colour: a blue branch now reads as
  cyan, blue and indigo sub-branches. `branchStructure(tree)` exposes the same
  numbers, so an export matches the canvas. Sectors have rounded corners.
- **`scroll`** — a chart that behaves like a list, for the `file` layout above
  all. The zoom stays at 1:1, the wheel scrolls instead of zooming, a scrollbar
  appears once the rows run past the bottom, and at the end of the list the
  wheel goes on to the page rather than trapping it.
- **Cards and connectors move as one.** The worker hands each frame back as a
  bitmap that goes on screen in the same task as the DOM cards placed from it,
  so a pan or an expand no longer shows connectors trailing their cards.
- **A chart that fits opens centred** instead of hanging from a root pinned to
  the top of an otherwise empty frame.

## 1.14 — released: links across the tree

A tree gives every node one parent, and most organisations have a second line
somewhere — a dotted-line report, someone on loan to another team.
[`links`](/api/options#links-across-the-tree) draws those as dashed lines
over the chart, without taking any part in where a node sits. An end inside a
collapsed branch is drawn to the branch, so the relationship stays visible
whatever is open.

It is the first step towards 2.0 rather than a substitute for it: the line is
drawn, but nothing about the layout changes to make room for it.

Alongside it, a node held still across a relayout — the parent of a lifted
cap, the target of a drop, the node whose children just loaded — now stays
still the whole way through, rather than trailing a frame behind the
animation.

## 1.15 — released: links that say what they are, and three layouts

A link can now carry a `label` on its middle and `arrow` heads at either end,
and is drawn in a soft colour of its own. On a chart of rows it runs between
the rows the way the tree's own connectors do — into the gap, along it on a
lane of its own, and into the other box — instead of as one arc laid across
the cards.

The `radial` layout is retired: `tidy`, `file` and `sunburst` remain. Nothing
it drew is lost that a sunburst does not draw better, and the plumbing it
alone needed (outward-turned labels, room reserved outside each node) goes
with it.

## 1.16 — released: links you can tell apart

A link can have a `color` of its own. With `linkHover`, pointing at a card
leaves its links as they are and fades the rest. Closing branches no longer
stacks several links on the same two cards: they are drawn as one, carrying
every label. And an arrowhead now sits on a straight stretch into its box
rather than on the bend before it.

## 1.17 — released: lines you can follow off the screen

Where a connector or link runs off the screen with its end out of sight, it
stops at a small arrow pointing the way to that end, turning as you pan past
it. Link labels scale with the zoom and stick to the edge rather than leaving
with their spot. The minimap takes the theme's card colours and can fade
while it is not in use.

## 1.18 — released: teams as columns

`stack` lists each team in short columns under its manager, the way a printed
org chart does, instead of one long row: a guide line down the side of each
column, a tick into every card. Only parents whose children are mostly leaves
stack, so the upper levels keep their rows. Someone opened inside a column
lists their own team under them, in the same column. Top-down `tidy` only, and
off by default.

## 1.19 — released: team boxes

`teamBoxes` puts a box behind each team — a manager and the people under them —
in rows or in columns, the guide line included. A manager of managers gets
none; open someone in a team and the box moves down to their own people. Its
colour is the theme's `teamFill`. Also: the arrow where a line runs off the
screen sits on the line round rounded elbows and curves, and the playground has
a forest example — several roots side by side.

## 1.20 — released: group boxes

`group` draws a titled box round a branch — a department, say: return a title
per node, and a node starts a box when its title is not the one of the box its
manager is in. Boxes nest, never overlap, open and close with the cards, and
are in the SVG and PNG exports. Connectors end at the box, so no line crosses a
title.

## 1.21 — released: group colours, titles that stay

A group can have colours of its own: `group` returns `{ title, fill, stroke,
titleColor }`. A group's title stays on screen while its box does, stuck to the
top of the view over the cards — HTML ones included — and stacked under the
title of the box it is in.

`teamBoxes` and its `teamFill` are gone: `group` draws a box round a team too,
with a title, and the two together only fought over the same room.

Connectors, links and group outlines are stronger in both themes — lines 3:1
against the page and inside a group — and the off-screen arrows bigger, one per
spot where several lines leave together.

## 1.22 — released: hold to drag, drop into a box

`dragAndDrop: 'hold'` picks a node up after a press held still, by mouse or
finger, and leaves a plain drag to the camera. A node can be dropped anywhere in
a group's box, not only on a card, and the boxes resize in the same animation,
which a `refresh()` in the middle no longer cuts short.

Safari no longer selects the cards' text during a drag, and a card can say which
of its text may be selected. A chart with flowing edges stops drawing while it
is scrolled out of view.

## 2.0 — beyond trees

Family trees, dependency graphs and git histories all give a node several ways
in, and every one of them also wants edges that are not tree edges: a
dotted-line report, a matrix relationship, a link between any two nodes.

Both are the same problem — a node can be reached more than one way, so
position stops being decided by a single parent and lines start crossing on
purpose rather than by accident. That is a second engine, not an option on this
one, which is why it is a major version and not a minor: everything a tree
takes for granted, from "one parent" to "no cycles" to "a subtree is
contiguous", stops being true.

What carries over is everything above it — the canvas, the worker, your own
components on the nodes, and the API for moving around.

---

Something missing, or ordered wrongly for what you are building?
[Open an issue](https://github.com/n1crack/klad/issues).
