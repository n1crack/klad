---
'@klad/engine': minor
'@klad/core': minor
---

`teamBoxes: true` puts a box behind each team — a manager and the people under them — so a team reads as one group. A team is a manager whose people on screen have nobody open under them, or with `stack`, a column's manager and everyone in the column, guide line included; a manager of managers gets no box. The box follows the cards (the manager's card joined to the band their people sit in), is filled with the new theme token `teamFill`, and is in the SVG and PNG exports. While it is on, cards across a row move `2 × TEAM_PAD` further apart so neighbouring boxes keep `spacing.x` between them. `tidy` only; `setLayoutOptions` can switch it live.
