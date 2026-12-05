---
'@klad/engine': major
'@klad/core': major
'@klad/vue': major
'@klad/react': major
---

**The `radial` layout is gone.** `layout` is now `'tidy' | 'file' | 'sunburst'`. A chart that still passes `layout: 'radial'` (a type error now) is drawn by `tidy`, the fallback for any unrecognised layout name, top-down because `orientation` only applies to a chart that asked for `tidy` by name.

Radial was the only layout that turned its labels or reserved room outside its nodes for them, so that plumbing is removed with it: `Frame.angles`, `Frame.labelSpace`, `ExportData.angles`, `ExportData.labelSpace`, `LayoutResult.angles` and `LayoutResult.labelSpace` no longer exist, and `@klad/engine` no longer exports `radial`. The straight centre-to-centre connector stays: `edgeStyle: 'spoke'` works on any layout, as before.
