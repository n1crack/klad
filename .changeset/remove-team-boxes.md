---
'@klad/engine': minor
'@klad/core': minor
---

`teamBoxes` and the theme's `teamFill` are removed, along with `TEAM_PAD` from the engine. `group` draws a box round a team too, with a title and colours of its own — return a title for each manager, e.g. ``(item, at) => at.depth === 2 ? `${item.name}’s team` : null`` — and the two together fought over the same room. A chart that passed `teamBoxes` draws no team boxes; in TypeScript the option no longer exists.
