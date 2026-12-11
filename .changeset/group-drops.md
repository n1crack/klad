---
'@klad/engine': minor
'@klad/core': minor
'@klad/vue': minor
'@klad/react': minor
---

`dragAndDrop: 'hold'` picks a node up after a press held still for about a third of a second, by mouse or finger, so a plain drag pans the chart wherever it begins. Letting go without moving is still a click.

A node can be dropped anywhere in a `group`'s box, not only on a card: it goes under the node the group starts at. Letting go in the box it is already in does nothing.

`refresh()` in the middle of a move — re-reading `group` right after a drop, say — no longer cuts the animation short. The cards and boxes carry on from where they are drawn, and the node held still stays held. A drop that lands while another move is still running starts from what is on screen too, instead of jumping to where that move was heading.
