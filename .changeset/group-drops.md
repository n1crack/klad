---
'@klad/engine': minor
'@klad/core': minor
'@klad/vue': minor
'@klad/react': minor
---

`dragAndDrop: 'modifier'` moves a node only when Ctrl or ⌘ is down as the drag starts, so a plain drag pans the chart wherever it begins. On touch, where there is no key to hold, it is the same as `true`.

A node can be dropped anywhere in a `group`'s box, not only on a card: it goes under the node the group starts at. Letting go in the box it is already in does nothing.

`refresh()` in the middle of a move — re-reading `group` right after a drop, say — no longer cuts the animation short. The cards and boxes carry on from where they are drawn, and the node held still stays held. A drop that lands while another move is still running starts from what is on screen too, instead of jumping to where that move was heading.
