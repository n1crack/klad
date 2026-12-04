---
'@klad/engine': minor
'@klad/core': minor
'@klad/vue': minor
'@klad/react': minor
---

**`links`: lines between nodes that are not parent and child.** A dotted-line report, a matrix relationship, a dependency across branches — `links: [{ from, to }]` draws each as a dashed curve laid over the chart. They take no part in the layout; every node is still placed by its one parent.

- An end that is not on screen — inside a collapsed branch, behind a `maxChildren` cap, outside a filter — is drawn to its nearest visible ancestor, so the link still says which branch the node is in. A link whose ends fold into the same node is not drawn, nor is one naming an id the tree does not have (with `loadChildren`, until that node arrives).
- Each link bows to the left of `from → to`, so two links between the same pair, one each way, are two arcs. Drawn over the node shapes and under their labels; under your own cards.
- Theme tokens `linkStroke`, `linkWidth` and `linkDash` (screen pixels; `[]` for solid). Included in SVG and PNG exports.
- The engine exports `resolveLinks`, which maps source-index pairs onto what is visible, and every adapter re-exports the `Link` type.
- The playground has a **Dotted lines** example.
