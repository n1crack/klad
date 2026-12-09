# @klad/engine

[![npm](https://img.shields.io/npm/v/@klad/engine?color=cb3837&logo=npm&logoColor=white&label=npm)](https://www.npmjs.com/package/@klad/engine)
[![gzip size](https://img.shields.io/bundlejs/size/@klad/engine?label=gzip)](https://bundlejs.com/?q=%40klad%2Fengine)
[![licence](https://img.shields.io/npm/l/@klad/engine?label=licence)](https://github.com/n1crack/klad/blob/main/LICENSE)

The layer of [Klad](https://github.com/n1crack/klad) under the bindings: tree
normalisation, the layouts (`tidy`, `file`, `sunburst`), orientation and RTL,
viewport maths (pan, zoom, inertia), a quadtree for hit-testing, the Canvas2D
renderer and the worker protocol. The main entry has no DOM dependency, so it
runs inside a Web Worker.

You only need this package to write a binding for a new framework. Otherwise
use [`@klad/core`](https://www.npmjs.com/package/@klad/core),
[`@klad/vue`](https://www.npmjs.com/package/@klad/vue) or
[`@klad/react`](https://www.npmjs.com/package/@klad/react); `@klad/core`'s
source is the reference for a binding.

```bash
npm install @klad/engine
```

```ts
import { normalize, layout } from '@klad/engine'

const tree = normalize([{ id: 'ceo' }, { id: 'cto', parentId: 'ceo' }])

const sizes = new Float64Array(tree.count * 2).fill(0)
for (let i = 0; i < tree.count; i++) {
  sizes[i * 2] = 180
  sizes[i * 2 + 1] = 64
}

const { boxes, bounds } = layout(tree, sizes, { spacingX: 16, spacingY: 48 })
```

`ChartHost`, the one module that touches the DOM, is exported from its own
subpath, `@klad/engine/host`, so the main entry stays importable inside the
worker the package ships (`worker/chart.worker.ts`).

How the packages fit together:
[CONTRIBUTING.md](https://github.com/n1crack/klad/blob/main/CONTRIBUTING.md).
Documentation: [klad.ozdemir.be](https://klad.ozdemir.be).

## Licence

[MIT](./LICENSE)
