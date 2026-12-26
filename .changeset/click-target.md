---
'@klad/core': minor
'@klad/react': minor
'@klad/vue': minor
---

`nodeClick` carries `target`, the element that was pressed. A button inside a card fires the event too, and `target?.closest('button')` tells the two apart.
