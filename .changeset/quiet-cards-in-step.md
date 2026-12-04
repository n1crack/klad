---
'@klad/engine': minor
'@klad/core': minor
---

Cards and connectors now move as one, and a few rendering faults are gone.

- **Drag and expand stay in sync.** The worker draws only when asked to render, and hands each frame back as a bitmap that is put on screen in the same task as the DOM cards are placed from it. Connectors no longer trail the cards on a pan, and the boxes under cards growing in on an expand no longer show round their edges.
- **`overlayCards` engine option.** When the host puts its own card over every node (core sets it whenever `renderNode` is given), the canvas draws no labels at the full tier, so a second name no longer shows through from behind a card.
- **`labelColour: 'transparent'` draws no labels** at all, rather than painting them invisibly — for a chart whose cards carry the text and which should show only its shape once zoomed out past them.
- **Straight connectors are drawn whole.** A child directly under its parent gets one straight segment, stroked in its own path; sharing a path with its siblings' trunks made Chrome's GPU rasteriser draw it as a hollow pair of hairlines. Bends use `arcTo`, which avoids a similar artefact on quadratic curves. The SVG export follows the same rule.
- **A softer toggle ring**, in the branch's own colour where the chart has one: a faint halo and a thin edge that rise and fade together, with no glow.
