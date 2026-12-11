---
'@klad/core': patch
---

A chart with `edgeFlow` stops drawing while it is scrolled out of view, in an iframe too, and carries on when it is back. It used to redraw sixty times a second wherever it was on the page.
