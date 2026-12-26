---
'@klad/core': patch
---

`ready` fires when the first layout is there, as documented, instead of right after creation. `getState().bounds` is filled in by then, and a camera set in the handler is where the chart opens. `setView` called before the first layout keeps its camera; the opening one used to replace it.
