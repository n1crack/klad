---
'@klad/core': minor
---

A chart that fits opens centred, and the card overlay does less work per frame.

- **The opening view centres a chart that fits.** On an axis where the whole chart fits at 1:1, it is centred on that axis instead of hanging from a root pinned to the top, which left the lower half of the screen empty. A chart too big for the frame opens as before, at 1:1 with its root near the top; file trees and wheels are unchanged.
- **Overlay cards are restyled only when they change.** Width, height, transform and opacity are compared with what was last written before being set, so a card that has not moved costs the browser no restyle. On a toggle, every card on screen was being rewritten on every frame.
- **No forced layout on a relayout.** The host's size is taken from the `ResizeObserver` instead of `getBoundingClientRect`, which made the browser lay out the freshly restyled overlay synchronously on every expand and collapse.
