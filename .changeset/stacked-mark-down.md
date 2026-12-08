---
'@klad/engine': patch
'@klad/core': patch
---

A closed card inside a stacked column now marks "more inside" with a short line straight down from where its own children are joined, instead of a stub out of its side. Opening it grows the children out of the tip of that line, and closing it shrinks them back into it, so the mark points where the children actually arrive. The line is cut to fit the gap above the next card in the column, so its dot never lands on it, at any zoom. Canvas and SVG/PNG export draw the same mark.
