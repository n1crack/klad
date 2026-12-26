import type { LayoutSettings, Theme } from '@klad/core'
import {
  minimapOptionFor,
  optionsForLayout,
  type Example,
  type LayoutName,
  type MinimapPosition,
} from './data.js'
import type { ThemeMode } from './theme.js'

/**
 * Turns whatever the playground is currently showing into the code that would
 * produce it, for any of the three stacks.
 *
 * The point of the playground is that you can dial a chart in by hand; the
 * point of this is that you do not then have to translate what you dialled
 * back into options by reading a sidebar. So the snapshot is taken from the
 * live controls (see `snapshot()` in main.ts), not from the example's declared
 * options — an edge radius dragged to 12 shows up as `edgeCornerRadius: 12`.
 *
 * What it deliberately does NOT emit is the node content: the cards are your
 * own DOM/JSX/template and each stack expresses them differently, so the
 * snippet marks where they go and leaves them to you. Everything above that
 * line is copy-pasteable as-is.
 */
export type Stack = 'vanilla' | 'vue' | 'react'

export interface ConfigSnapshot {
  example: Example
  mode: ThemeMode
  /** The shape the chart is currently drawn in. */
  layout: LayoutName
  minimapOn: boolean
  minimapPosition: MinimapPosition
  /** The viewer's own silhouette colour, or `null` while the mode's default applies. */
  minimapSilhouette: string | null
  /**
   * The theme tokens the SIDEBAR has applied — not the resolved theme. A
   * snippet restating every default is a worse answer than a short one, and a
   * default is exactly what the reader gets by omitting the token.
   */
  theme: Partial<Theme>
  /** The layout knobs the SIDEBAR has applied, over what the example declares. */
  layoutSettings: Partial<LayoutSettings>
  ringEnabled: boolean
  /** Whether the example renders node content at all (`content: 'none'` does not). */
  hasNodeContent: boolean
}

/** The `theme` to print: what the example declares, then what the sidebar applied over it. */
function themeOf(snapshot: ConfigSnapshot): Partial<Theme> {
  return { ...snapshot.example.options.theme, ...snapshot.theme }
}

/**
 * The options to print, in a deliberate order: what the chart IS (data, node
 * size, label), then how it is laid out, then how it looks. Alphabetical would
 * scatter `orientation` and `rtl` apart and bury `data` in the middle.
 *
 * `ring` is only printed when it is off, `minimap` only when it is on: a
 * snippet restating every default is a worse answer than a short one, and
 * these two are the controls whose default is the common case.
 */
/** Whether the snippet should carry a `nodeDrop` handler — see `dropHandler`. */
function hasDrop(snapshot: ConfigSnapshot): boolean {
  return Boolean(optionsForLayout(snapshot.example, snapshot.layout).dragAndDrop)
}

/**
 * The body of a `nodeDrop` handler, shared by all three stacks.
 *
 * Printed for any example with dragging on, because the option alone is only
 * half the feature: the chart moves the node on screen either way, and this is
 * where an app makes that stick. Saying so in the snippet is the difference
 * between a demo and something a reader can ship.
 */
const DROP_BODY = `// Fires BEFORE the move is applied. Send it to your server here, or
  // call event.preventDefault() to refuse it and leave the tree alone.
  console.log(event.ids, '->', event.parentId ?? '(root)', 'at', event.index)`

function optionsOf(snapshot: ConfigSnapshot): [key: string, value: unknown][] {
  const example = snapshot.example
  // The options as the chart ACTUALLY received them — the example's own with
  // the layout's presentation preset over the top (see `LAYOUT_PRESETS`).
  // Printing only what the example declared would omit the node size and
  // content settings that make the shape on screen look the way it does.
  const declared = {
    ...optionsForLayout(example, snapshot.layout),
    ...snapshot.layoutSettings,
  } as Record<string, unknown>
  const entries: [string, unknown][] = [['data', RAW('data')]]

  // `layout` and its tuning knobs sit with `orientation`: they are all "how
  // the tree is arranged", and a snippet that showed a sunburst example
  // without the one option that makes it a sunburst would not reproduce what
  // the viewer is looking at.
  for (const key of [
    'nodeSize',
    'label',
    'layout',
    'edgeStyle',
    'layoutStep',
    'rowGap',
    'stack',
    'group',
    'maxRings',
    'centre',
    'colourBranches',
    // Two more of the same kind: a wheel pasted without its lock pans away
    // from centre on the first drag, and without its floor zooms down to a
    // dot — neither of which is the chart the reader is looking at.
    'lockPan',
    'zoomLimits',
    // Same again: a file tree pasted without it zooms instead of scrolling.
    'scroll',
    'orientation',
    'rtl',
    'collapsedByDefault',
    'toggleOnNodeClick',
    // Both default to off, and both are the whole point of the example that
    // turns them on. A drag-and-drop snippet that omitted `dragAndDrop: true`
    // would paste into a chart that pans when you drag a card, and leave the
    // reader with no way to find out why.
    'dragAndDrop',
    'dragHandle',
    'cardPreview',
    'selection',
    // Both default to absent, and a snippet without them reproduces a chart
    // that has its whole tree already — which is the opposite of the example
    // that sets them.
    'mayHaveChildren',
    'loadChildren',
    // Without these the snippet reproduces an unreadable level of a hundred
    // and change, which is the thing the example exists to not be.
    'maxChildren',
    'pinChildren',
    // Same rule again: each is the entire point of the example that sets it,
    // and a snippet that left it out would paste into a chart that quietly
    // does not do the thing the reader just watched it do.
    'canMove',
    'keyboardEditing',
    'edgeFlow',
    'links',
    'linkHover',
  ]) {
    if (declared[key] === undefined) continue
    // The default, spelled out by `optionsForLayout` only so a layout switch
    // turns it off — not something a pasted snippet needs to say.
    if (key === 'scroll' && declared[key] === false) continue
    // An example's own words for a function option, if it wrote any — see
    // `Example.source`. A minified arrow is not a snippet anybody can use.
    const written = example.source?.[key]
    entries.push([key, written === undefined ? declared[key] : RAW(written)])
  }
  if (declared.nodeSize === undefined) entries.push(['nodeSize', { w: 180, h: 64 }])
  if (declared.label === undefined) entries.push(['label', RAW("(item) => String(item.name ?? '')")])

  if (snapshot.minimapOn) {
    const minimap = minimapOptionFor(example, true, snapshot.minimapPosition, snapshot.mode)
    entries.push([
      'minimap',
      typeof minimap === 'object' && snapshot.minimapSilhouette !== null
        ? { ...minimap, silhouetteColour: snapshot.minimapSilhouette }
        : minimap,
    ])
  }
  if (!snapshot.ringEnabled) entries.push(['ring', false])
  const theme = themeOf(snapshot)
  if (Object.keys(theme).length > 0) entries.push(['theme', theme])
  return entries
}

/**
 * A value to print verbatim rather than serialise — a function, or a reference
 * to something the reader is expected to supply (`data`). Marked with a class
 * rather than a magic string prefix so nothing a real option could contain can
 * be mistaken for one.
 */
class Raw {
  constructor(readonly source: string) {}
}
function RAW(source: string): Raw {
  return new Raw(source)
}

/**
 * `JSON.stringify` with JS object syntax rather than JSON's: unquoted keys
 * where they are identifiers, single quotes, trailing-comma-free, and
 * functions printed as their own source rather than dropped (which is what
 * `JSON.stringify` does to them — silently, and it is exactly the interesting
 * part of `nodeSize: (item) => ...`).
 */
function print(value: unknown, indent: string): string {
  if (value instanceof Raw) return value.source
  if (typeof value === 'function') return printFunction(value as (...args: unknown[]) => unknown, indent)
  if (typeof value === 'string') return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return String(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    const inner = indent + '  '
    return `[\n${value.map((item) => `${inner}${print(item, inner)},`).join('\n')}\n${indent}]`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return '{}'
    // Short objects on one line: `{ w: 180, h: 64 }` is a size, not a
    // structure, and stacking it over four lines makes it read as one.
    const oneLine = `{ ${entries.map(([k, v]) => `${key(k)}: ${print(v, indent)}`).join(', ')} }`
    if (oneLine.length + indent.length <= 72 && !oneLine.includes('\n')) return oneLine
    const inner = indent + '  '
    return `{\n${entries.map(([k, v]) => `${inner}${key(k)}: ${print(v, inner)},`).join('\n')}\n${indent}}`
  }
  return String(value)
}

function key(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`
}

/**
 * A function's own source, re-indented to where it is being printed.
 *
 * The source is whatever the bundler left behind — readable in dev, minified
 * in a production build — but it is always VALID, which is what matters for
 * something the reader is going to paste. The alternative (a `/* your function
 * here *\/` placeholder) would drop the most interesting option an example
 * has: the variable-node-size example IS its `nodeSize` function.
 */
function printFunction(fn: (...args: unknown[]) => unknown, indent: string): string {
  const source = fn.toString().trim()
  const lines = source.split('\n')
  if (lines.length === 1) return source
  const base = lines
    .slice(1)
    .filter((line) => line.trim() !== '')
    .reduce((min, line) => Math.min(min, line.length - line.trimStart().length), Number.POSITIVE_INFINITY)
  const strip = Number.isFinite(base) ? base : 0
  return lines.map((line, i) => (i === 0 ? line : indent + line.slice(strip))).join('\n')
}

/**
 * `key: value` lines for the options object, at `indent`. `data` prints as the
 * shorthand `data,` — `data: data` is what a generator writes, not what a
 * person would.
 */
function optionLines(snapshot: ConfigSnapshot, indent: string): string {
  return optionsOf(snapshot)
    .map(([name, value]) =>
      value instanceof Raw && value.source === name
        ? `${indent}${name},`
        : `${indent}${name}: ${print(value, indent)},`,
    )
    .join('\n')
}

/**
 * A one-line note about the two things the snippet cannot carry: the data
 * itself, and the node content. Both are the reader's own, and saying so in
 * the code beats a snippet that looks complete and then renders nothing.
 */
const DATA_NOTE = '// `data` is your own array of { id, parentId?, ... }.'

function nodeContentNote(hasNodeContent: boolean): string {
  return hasNodeContent
    ? '// The card itself is your own markup — this is everything else.'
    : '// No node content: the chart is pure canvas, which is this example.'
}

function vanilla(snapshot: ConfigSnapshot): string {
  const content = snapshot.hasNodeContent
    ? `\n  renderNode: (element, context) => {\n    element.textContent = String(context.item.name ?? '')\n  },`
    : ''
  const drop = hasDrop(snapshot)
    ? `

chart.on('nodeDrop', (event) => {
  ${DROP_BODY}
})`
    : ''
  return `import { createKlad } from '@klad/core'

${DATA_NOTE}
${nodeContentNote(snapshot.hasNodeContent)}

const chart = createKlad(host, {
${optionLines(snapshot, '  ')}${content}
})${drop}
`
}

function vue(snapshot: ConfigSnapshot): string {
  const slot = snapshot.hasNodeContent
    ? `
    <template #node="{ item }">
      <div class="card">{{ item.name }}</div>
    </template>`
    : ''
  const drop = hasDrop(snapshot)
  const dropHandler = drop
    ? `

function onNodeDrop(event: NodeDropEvent) {
  ${DROP_BODY}
}`
    : ''
  return `<script setup lang="ts">
import { Klad, type Options${drop ? ', type NodeDropEvent' : ''} } from '@klad/vue'

${DATA_NOTE}
${nodeContentNote(snapshot.hasNodeContent)}

const options: Options = {
${optionLines(snapshot, '  ')}
}${dropHandler}
</script>

<template>
  <Klad :options="options"${drop ? ' @node-drop="onNodeDrop"' : ''}>${slot}
  </Klad>
</template>
`
}

function react(snapshot: ConfigSnapshot): string {
  const children = snapshot.hasNodeContent
    ? `>
      {(context) => <div className="card">{String(context.item.name ?? '')}</div>}
    </Klad>`
    : ' />'
  const drop = hasDrop(snapshot)
  const dropHandler = drop
    ? `

  const onNodeDrop = useCallback((event: NodeDropEvent) => {
    ${DROP_BODY.split('\n').join('\n  ')}
  }, [])`
    : ''
  return `import { useMemo${drop ? ', useCallback' : ''} } from 'react'
import { Klad, type Options${drop ? ', type NodeDropEvent' : ''} } from '@klad/react'

${DATA_NOTE}
${nodeContentNote(snapshot.hasNodeContent)}

export function Chart() {
  const options = useMemo<Options>(
    () => ({
${optionLines(snapshot, '      ')}
    }),
    [],
  )${dropHandler}

  return (
    <Klad options={options}${drop ? ' onNodeDrop={onNodeDrop}' : ''}${children}
  )
}
`
}

const GENERATORS: Record<Stack, (snapshot: ConfigSnapshot) => string> = { vanilla, react, vue }

/** The code for `stack` that reproduces `snapshot`. */
export function generateCode(stack: Stack, snapshot: ConfigSnapshot): string {
  return GENERATORS[stack](snapshot)
}
