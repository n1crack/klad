---
'@klad/engine': minor
'@klad/core': minor
'@klad/vue': minor
'@klad/react': minor
---

**Links: a colour of their own, a hover focus, no stacked copies under a collapsed branch, and arrowheads off the bend.**

- `color` on a link paints its line, arrowheads, the ring on a hidden end and its label's outline; omitted, the theme's `linkStroke` as before. Canvas, SVG and PNG all draw it. `LinkStyle.colors`, `Frame.linkColors` and `ExportData.linkColors` carry it.
- `linkHover: true`: the card under the pointer keeps its links as they are and every other link fades. Off by default. The engine takes it as `setLinkFocus(sourceIndex)` and draws it from `Frame.linkFocus`.
- Links that land on the same two cards only because branches are closed are drawn as one, labelled with each of their labels once (`Mentor ×2 · On loan`), in their colour if they agree, without arrowheads. They come apart again when a branch opens; links whose ends are both on screen are never merged. On screen and in exports alike — see `resolveLinkSet`.
- The leg into a box always ends in a straight stretch: a rounded corner takes at most half of it, and the first two lanes sit a third of the way into the gap between rows rather than a fifth. An arrowhead that would not fit in about half of that stretch is drawn smaller rather than over the corner.
