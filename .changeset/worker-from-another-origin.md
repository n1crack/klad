---
'@klad/engine': patch
'@klad/core': patch
---

The worker starts when Klad's scripts come from another origin than the page, such as a Vite dev server beside an app server, or a CDN. Before, `createKlad` threw there. A worker that a CSP blocks, or whose script does not load, now falls back to the main thread; the chart used to stay blank.
