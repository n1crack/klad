---
'@klad/core': patch
---

**The node a `showMore`, `reveal`, `focus`, drop or `loadChildren` holds still now stays still the whole way through.** The hold corrected the camera after each frame was drawn, so it trailed the node by a frame's travel — close to a hundred pixels mid-transition at a low frame rate — and its last correction was never drawn at all, leaving the cards a few pixels off once the chart settled. It now rides the same curve as an expand or collapse, solved before each frame is drawn.
