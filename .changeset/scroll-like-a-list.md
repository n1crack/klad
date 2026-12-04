---
'@klad/core': minor
---

**`scroll` option: a chart that scrolls like a list.** For the `file` layout above all. The zoom stays at 1:1 and the content stays inside its box. The wheel and the trackpad scroll it instead of zooming, and a scrollbar appears on the right edge once the list runs past the bottom. You can drag the scrollbar's thumb, or press its track to page.

- A list shorter than its box sits at the top. One narrower than its box sits at the leading edge.
- At the end of the list, the wheel goes on to the page, so an embedded tree does not trap the reader's scroll.
- Dragging, flinging, the keyboard and a toggle's anchor all keep to the same bounds.
- `zoomLimits` are ignored while it is on, and `fit()` scrolls to the top.
- It can be switched on and off through `update()`.
