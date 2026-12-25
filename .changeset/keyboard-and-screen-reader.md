---
'@klad/core': minor
'@klad/engine': minor
---

Better from the keyboard and with a screen reader. The focused node is ringed on the chart for as long as it has focus, with reduced motion too. When it is closed away, filtered out or removed, focus goes to the nearest node above it; before, focus was lost, and the tree could drop out of the tab order altogether. `Shift` + `Space` selects the focused node when `selection` is on, and rows say whether they are selected. `ariaLabel` names the chart. On a tree of more than 100 rows, each row gives its place among its siblings instead of among all rows. Keys that do nothing on a chart (`m` without `dragAndDrop`, `Delete` and `Alt` + arrows without `keyboardEditing`) and anything with Ctrl or Cmd are left to the browser.

With `rtl`, dropping beside a node on a `tidy` chart puts it on the side you dropped it: "before" and "after" were swapped.
