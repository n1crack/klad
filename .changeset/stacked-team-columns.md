---
'@klad/engine': minor
'@klad/core': minor
'@klad/react': minor
'@klad/vue': minor
---

New `stack` option for the `tidy` layout: a team is drawn as short columns of cards under its manager instead of one long row, joined by a guide line down the side of each column — the way a printed org chart lists the people at the bottom of each branch. `stack: true` uses up to 3 columns of up to 6 cards, a number sets the column limit, `{ columns, rows }` sets both. A parent stacks when most of its children are leaves, so managers of managers keep the usual row. Opening someone inside a column lists their own children under them in the same column. Top-down only; off by default, and off it changes nothing.
