# @klad/react

[![npm](https://img.shields.io/npm/v/@klad/react?color=cb3837&logo=npm&logoColor=white&label=npm)](https://www.npmjs.com/package/@klad/react)
[![gzip size](https://img.shields.io/bundlejs/size/@klad/react?label=gzip)](https://bundlejs.com/?q=%40klad%2Freact)
[![licence](https://img.shields.io/npm/l/@klad/react?label=licence)](https://github.com/n1crack/klad/blob/main/LICENSE)

[Klad](https://github.com/n1crack/klad) for React. Klad draws trees (org
charts, file trees, any hierarchy) on a `<canvas>` in a Web Worker, and mounts
your React components only for the nodes on screen and large enough to read.

```bash
npm install @klad/react
```

Peer dependencies: `react >=19`, `react-dom >=19`.

```tsx
import { Klad, type Options } from '@klad/react'

const options: Options = {
  data: [
    { id: 'ceo', name: 'Jamie Fox', title: 'CEO' },
    { id: 'cto', parentId: 'ceo', name: 'Amy Chen', title: 'CTO' },
    { id: 'cfo', parentId: 'ceo', name: 'Priya Rao', title: 'CFO' },
  ],
}

export function Chart() {
  return (
    <Klad options={options} style={{ width: '100%', height: '100vh' }}>
      {({ item, hasChildren, open, toggle }) => (
        <div className="card">
          <strong>{String(item.name)}</strong>
          {hasChildren && (
            <button type="button" onClick={toggle}>
              {open ? '−' : '+'}
            </button>
          )}
        </div>
      )}
    </Klad>
  )
}
```

The render prop runs only for the nodes in view, into elements that are
reused as you pan. Leave it out and the canvas draws every node itself, with
no DOM per node.

The imperative API is on a `ref` to `<Klad>` (`chartRef.current?.api`), or
`useKlad()` inside it.

Guide, API reference and playground: [klad.ozdemir.be](https://klad.ozdemir.be).

## Licence

[MIT](./LICENSE)
