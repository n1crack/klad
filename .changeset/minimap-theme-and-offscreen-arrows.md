---
'@klad/engine': minor
'@klad/core': minor
'@klad/vue': minor
'@klad/react': minor
---

**Lines you can follow off the screen, labels that fit the zoom, and a minimap in the theme's colours.**

- Where a connector or link runs off the screen with its end out of sight, the line stops at a small filled arrow just inside that edge, pointing at where the end is — one of eight ways, so up or down always reads, hanging on the side it points to, and turning smoothly as you pan past the end. Theme `offscreenArrows` (default `true`) turns it off.
- A link label shrinks with the chart when zoomed out, is left out once too small to read or when it would land on another label, and when its spot goes off the screen sticks to the edge, just inside the arrow, sliding along the link as you pan (`linkLabelPoint`).
- The minimap plate and border take the theme's `nodeFill` and `nodeStroke` rather than a fixed white plate, and follow `setTheme`. `minimap.idleOpacity` fades it while the pointer is elsewhere.
