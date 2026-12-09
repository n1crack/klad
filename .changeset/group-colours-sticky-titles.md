---
'@klad/engine': minor
'@klad/core': minor
---

A group can have colours of its own: `group` may return `{ title, fill?, stroke?, titleColor? }` instead of the title, any CSS colour; a field left out is the theme's, and only the title decides where a group starts. The canvas, the SVG and PNG exports and the open/close transitions all paint with them.

A group's title stays on screen while its box does. In its strip it slides along to the part of the box in view; once the strip goes above the view it sticks to the top, inside the box, on a small chip over the cards, until the box's bottom takes it away, and a stuck title inside another stacks under it. With HTML cards (`renderNode`) the page draws the stuck chip, over the cards; the canvas draws it otherwise. Placement is one pass over the groups per frame, and only stuck titles — a few numbers each, on the frames that have any — cross from the worker.
