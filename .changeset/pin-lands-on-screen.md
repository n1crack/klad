---
'@klad/core': patch
---

**The node a `showMore`, `reveal`, `focus` or drop holds still now ends exactly where it started.** The last camera correction of the hold landed after that frame was drawn, and nothing drew another, so the cards were left off by however far the node travelled in the final frame — a pixel or two at a high frame rate, tens of pixels at a low one.
