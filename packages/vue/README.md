# @klad/vue

[![npm](https://img.shields.io/npm/v/@klad/vue?color=cb3837&logo=npm&logoColor=white&label=npm)](https://www.npmjs.com/package/@klad/vue)
[![gzip size](https://img.shields.io/bundlejs/size/@klad/vue?label=gzip)](https://bundlejs.com/?q=%40klad%2Fvue)
[![licence](https://img.shields.io/npm/l/@klad/vue?label=licence)](https://github.com/n1crack/klad/blob/main/LICENSE)

[Klad](https://github.com/n1crack/klad) for Vue 3. Klad draws trees (org
charts, file trees, any hierarchy) on a `<canvas>` in a Web Worker, and mounts
your Vue components only for the nodes on screen and large enough to read.

```bash
npm install @klad/vue
```

Peer dependency: `vue >=3.5 <4`.

```vue
<script setup lang="ts">
import { Klad } from '@klad/vue'
import type { Options } from '@klad/vue'

const options: Options = {
  data: [
    { id: 'ceo', name: 'Jamie Fox', title: 'CEO' },
    { id: 'cto', parentId: 'ceo', name: 'Amy Chen', title: 'CTO' },
  ],
}
</script>

<template>
  <Klad :options="options" style="width: 100%; height: 100vh">
    <template #node="{ item, hasChildren, open, toggle }">
      <div class="card">
        <strong>{{ String(item.name ?? '') }}</strong>
        <button v-if="hasChildren" type="button" @click="toggle">
          {{ open ? '−' : '+' }}
        </button>
      </div>
    </template>
  </Klad>
</template>
```

The imperative API is on `useKlad()` in a component inside `<Klad>`
(`const { api, state } = useKlad()`), or on a template `ref` to `<Klad>`.

Guide, API reference and playground: [klad.ozdemir.be](https://klad.ozdemir.be).

## Licence

[MIT](./LICENSE)
