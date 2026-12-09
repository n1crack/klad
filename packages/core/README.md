# @klad/core

[![npm](https://img.shields.io/npm/v/@klad/core?color=cb3837&logo=npm&logoColor=white&label=npm)](https://www.npmjs.com/package/@klad/core)
[![gzip size](https://img.shields.io/bundlejs/size/@klad/core?label=gzip)](https://bundlejs.com/?q=%40klad%2Fcore)
[![licence](https://img.shields.io/npm/l/@klad/core?label=licence)](https://github.com/n1crack/klad/blob/main/LICENSE)

[Klad](https://github.com/n1crack/klad) without a framework. Klad draws trees
(org charts, file trees, any hierarchy) on a `<canvas>` in a Web Worker, and
mounts your own DOM only for the nodes on screen and large enough to read.

Give it a flat array of `{ id, parentId }`. Draw it as an org chart (`tidy`),
indented rows (`file`) or a wheel you can drill into (`sunburst`).

This package is one function, `createKlad`.

```bash
npm install @klad/core
```

```ts
import { createKlad, type Options } from '@klad/core'

const options: Options = {
  data: [
    { id: 'ceo', name: 'Jamie Fox', title: 'CEO' },
    { id: 'cto', parentId: 'ceo', name: 'Amy Chen', title: 'CTO' },
  ],
  renderNode(element, context) {
    element.innerHTML = `<strong>${String(context.item.name ?? '')}</strong>`
  },
}

const chart = createKlad(document.getElementById('chart')!, options)
chart.on('nodeClick', ({ id, item }) => console.log(id, item))
// chart.destroy() when done
```

With Vue or React, use [`@klad/vue`](https://www.npmjs.com/package/@klad/vue)
or [`@klad/react`](https://www.npmjs.com/package/@klad/react) instead. Both are
built on this package.

Guide, API reference and playground: [klad.ozdemir.be](https://klad.ozdemir.be).

## Licence

[MIT](./LICENSE)
