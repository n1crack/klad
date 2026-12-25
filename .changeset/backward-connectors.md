---
'@klad/engine': patch
'@klad/core': patch
---

With `orientation: 'rl'` or `'bt'`, connectors join the edges of the cards that face each other. They used to run between the far edges, which a `bezier` curve showed by coming out above or below the parent's card. The mark on a closed card hangs off the side its branch opens on, and children grow out of that side, on the canvas and in the SVG and PNG exports. `edgeStyle: 'folder'` on a chart that grows sideways is drawn as an elbow from side to side, instead of a line out of the bottom of the card.
