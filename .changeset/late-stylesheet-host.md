---
'@klad/core': patch
---

A chart whose element is positioned by a stylesheet fills its place even when the stylesheet loads after the chart is made, as it can in Safari. The chart used to write `position: relative` on the element, which beat the rule when it arrived, and the chart stayed too short. It now sets `contain: layout` instead, and only on an element with no position of its own.
