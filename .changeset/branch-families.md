---
'@klad/engine': minor
'@klad/core': minor
---

Branch colours with more than one hue, and highlight states that keep them.

- **`Theme.paletteDrift`.** Spreads a top-level branch's hue across its children, up to the given number of degrees either side, and spreads it again (half as widely) at each level below. A branch that holds most of the tree no longer fills most of a sunburst with one colour: its sub-branches get related hues of their own, such as cyan, blue and indigo for a blue branch. The default `0` keeps one hue per branch, as before.
- **`branchStructure(tree)`**, exported from the engine, gives each node's branch, its depth within the branch and its hue shift. The engine and core's export both use it, so an SVG or PNG export has the same colours as the canvas.
- **A lit sunburst sector keeps its own outline** under `nodeHighlightRecolours: false`, instead of taking the amber `highlightStroke`. Its label ink is now chosen against the lifted fill, so the label stays readable when the hover lightens a sector on a dark theme.
