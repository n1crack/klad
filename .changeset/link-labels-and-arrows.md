---
'@klad/engine': minor
'@klad/core': minor
'@klad/vue': minor
'@klad/react': minor
---

**Links can carry a label and arrowheads, and are drawn in a soft colour.**

- `label` puts text on the link's middle, on a small pill in the theme's new `linkLabelFont` (`surface` behind it, `labelColour` text, `linkStroke` outline). Shown from the zoom at which node labels appear; included in SVG and PNG exports.
- `arrow: 'start' | 'end' | 'both'` draws arrowheads, sized from `linkWidth` and constant on screen like the dash. `'none'` is the default.
- `linkStroke` defaults to a soft violet (`#a78bfa`, in both themes) instead of slate grey, so a link reads as its own kind of line next to the grey connectors.
- Lanes are now handed out per gap between rows, so the first link through any gap takes the first lane, and labels on neighbouring lanes sit at different points along them.
- The engine's `setLinks` takes a second argument, `LinkStyle` (arrows and labels by link), `Frame` and `ExportData` gain `linkArrows` and `linkLabels`, `resolveLinks` can report which links it kept, and `LINK_ARROW_END` / `LINK_ARROW_START` are exported.
