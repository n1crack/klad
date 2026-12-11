<script setup lang="ts">
import { withBase } from 'vitepress'

/** A live playground example in a frame: `<Demo example="links" title="…" />`. */
const props = defineProps<{ example: string; title: string; height?: number }>()

// `withBase`, because this is a raw `src` and not a VitePress link. `v` names
// the playground build, so a deploy is never shown from a cached frame.
const src = withBase(`/playground/?example=${props.example}&embed=1&v=${__PLAYGROUND_BUILD__}`)
</script>

<template>
  <div class="demo-frame" :style="height ? { '--demo-height': `${height}px` } : undefined">
    <iframe :src="src" :title="title" loading="lazy" />
  </div>
</template>
