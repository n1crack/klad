---
'@klad/engine': minor
'@klad/core': minor
---

`group`: a titled box round a branch — a department, say. Return a title per node; a node starts a box when its title is not the one of the box its manager is in, so the box holds everyone under it with the same title or none. Each group is laid out as one block, so boxes nest and never overlap; connectors into a group end at its box; boxes open and close with the cards and are in the SVG and PNG exports. Theme tokens `groupFill`, `groupStroke`, `groupTitle`, `groupTitleFont`. Connectors in `bt` and `rl` now join the two facing edges of their cards.
