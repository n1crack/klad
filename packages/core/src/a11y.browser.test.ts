import { describe, expect, it } from 'vitest'
import { normalize } from '@klad/engine'
import { createA11yTree, type A11yTree } from './a11y.js'
import { createKlad } from './index.js'

const DATA = [
  { id: 'a', name: 'Root' },
  { id: 'b', parentId: 'a', name: 'Left' },
  { id: 'c', parentId: 'a', name: 'Right' },
  { id: 'd', parentId: 'b', name: 'Leaf' },
]

function make() {
  const el = document.createElement('div')
  el.style.width = '800px'
  el.style.height = '600px'
  document.body.appendChild(el)
  return createKlad(el, {
    data: DATA,
    nodeSize: { w: 120, h: 48 },
    label: (item) => String(item.name ?? ''),
    worker: false,
  })
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)))

/**
 * Waits out a camera tween (200ms — see `animateTo` in index.ts) plus a frame
 * for the paint it lands on.
 *
 * A single `nextFrame()` is NOT enough to observe a camera move, and the
 * difference is a race rather than a slow machine: `animateTo` schedules its
 * first step with `requestAnimationFrame`, so that step and the test's own
 * `nextFrame` run in the SAME frame, the step first. If that frame happens to
 * fire with no measurable time elapsed since the tween started, the eased
 * progress is 0 and the camera is still exactly where it was — which is how
 * this passed locally for months and failed on CI.
 */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 260))

describe('accessibility tree', () => {
  it('mirrors the chart as a role=tree', async () => {
    const chart = make()
    await nextFrame()
    const tree = document.querySelector('[role="tree"]')
    expect(tree).not.toBeNull()
    expect(tree!.querySelectorAll('[role="treeitem"]').length).toBe(4)
    chart.destroy()
  })

  it('exposes names, levels, and expanded state', async () => {
    const chart = make()
    await nextFrame()
    const root = document.querySelector('[role="treeitem"]')!
    expect(root.getAttribute('aria-level')).toBe('1')
    expect(root.getAttribute('aria-expanded')).toBe('true')
    expect(root.textContent).toContain('Root')
    chart.destroy()
  })

  it('omits aria-expanded on leaves', async () => {
    const chart = make()
    await nextFrame()
    const leaf = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Leaf'),
    )!
    expect(leaf.hasAttribute('aria-expanded')).toBe(false)
    chart.destroy()
  })

  it('reflects a collapse in aria-expanded', async () => {
    const chart = make()
    await nextFrame()
    chart.api.collapse('b')
    await nextFrame()
    const node = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Left'),
    )!
    expect(node.getAttribute('aria-expanded')).toBe('false')
    chart.destroy()
  })

  it('stays in the accessibility tree rather than being display:none', async () => {
    const chart = make()
    await nextFrame()
    const tree = document.querySelector('[role="tree"]') as HTMLElement
    expect(getComputedStyle(tree).display).not.toBe('none')
    chart.destroy()
  })

  it('toggles a node on Enter', async () => {
    const chart = make()
    await nextFrame()
    const node = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Left'),
    )! as HTMLElement
    node.focus()
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await nextFrame()
    expect(chart.api.getState().visibleCount).toBe(3)
    chart.destroy()
  })

  it('moves the camera when focus moves', async () => {
    const chart = make()
    chart.api.zoomTo(2)
    // Zoom is a tween of its own; reading the camera one frame in would
    // compare against a mid-flight value that is still moving on its own.
    await settle()
    const before = { ...chart.api.getState().camera }
    const leaf = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Leaf'),
    )! as HTMLElement
    leaf.focus()
    await settle()
    const after = chart.api.getState().camera
    expect(after.x !== before.x || after.y !== before.y).toBe(true)
    chart.destroy()
  })

  it('returns to the root on Home', async () => {
    const chart = make()
    await nextFrame()
    const leaf = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Leaf'),
    )! as HTMLElement
    leaf.focus()
    leaf.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    await nextFrame()
    expect(document.activeElement?.textContent).toContain('Root')
    chart.destroy()
  })

  // Regression: expandAll, collapseAll, and deep expand/collapse all mutate `open`
  // without going through setOpenFlag. They used to leave aria-expanded stale, so the
  // mirror told a screen-reader user the opposite of what the chart showed.
  it('refreshes aria-expanded after collapseAll and expandAll', async () => {
    const chart = make()
    await nextFrame()
    const expandedOf = (name: string) =>
      Array.from(document.querySelectorAll('[role="treeitem"]'))
        .find((el) => el.textContent?.includes(name))
        ?.getAttribute('aria-expanded')

    expect(expandedOf('Root')).toBe('true')

    chart.api.collapseAll()
    await nextFrame()
    expect(expandedOf('Root')).toBe('false')

    chart.api.expandAll()
    await nextFrame()
    expect(expandedOf('Root')).toBe('true')
    chart.destroy()
  })

  it('refreshes aria-expanded after a deep collapse', async () => {
    const chart = make()
    await nextFrame()
    chart.api.collapse('a', true)
    await nextFrame()
    const root = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Root'),
    )!
    expect(root.getAttribute('aria-expanded')).toBe('false')
    chart.destroy()
  })

  it('does not rebuild the mirror when only the highlight changes', async () => {
    const chart = make()
    await nextFrame()
    const before = document.querySelector('[role="treeitem"]')
    chart.api.highlight(['b'])
    await nextFrame()
    // Same element object means the mirror was not torn down and rebuilt.
    expect(document.querySelector('[role="treeitem"]')).toBe(before)
    chart.destroy()
  })

  it('is removed on destroy', async () => {
    const chart = make()
    await nextFrame()
    chart.destroy()
    expect(document.querySelector('[role="tree"]')).toBeNull()
  })

  // Pooling reuses rows positionally, so a row that holds focus can end up
  // reassigned to a different node after an update. Focus must follow the
  // *node*: inserting 'e' as a new first child of the root shifts every node
  // in that subtree over by one slot in preorder (a, e, b, d, c instead of
  // a, b, d, c), so the pooled row that used to show 'Leaf' gets repurposed
  // for 'Left' — the focused row's content changes out from under it unless
  // focus is explicitly re-pointed at wherever 'Leaf' landed.
  it('keeps focus on the same node when pooling reassigns its row', async () => {
    const chart = make()
    await nextFrame()
    const leafBefore = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Leaf'),
    )! as HTMLElement
    leafBefore.focus()
    expect(document.activeElement).toBe(leafBefore)

    chart.update([
      { id: 'a', name: 'Root' },
      { id: 'e', parentId: 'a', name: 'Extra' },
      { id: 'b', parentId: 'a', name: 'Left' },
      { id: 'c', parentId: 'a', name: 'Right' },
      { id: 'd', parentId: 'b', name: 'Leaf' },
    ])
    await nextFrame()

    // The DOM node that used to hold focus now shows a different node.
    expect(leafBefore.textContent).not.toContain('Leaf')
    // Focus followed 'Leaf' to wherever it landed instead.
    const active = document.activeElement as HTMLElement
    expect(active.dataset.orgchartId).toBe('d')
    expect(active.textContent).toContain('Leaf')
    chart.destroy()
  })

  it('drops focus rather than leaving it on a row that now shows a different node', async () => {
    const chart = make()
    await nextFrame()
    const leaf = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Leaf'),
    )! as HTMLElement
    leaf.focus()
    expect(document.activeElement).toBe(leaf)

    // 'd' (Leaf) no longer exists; the row that used to represent it is
    // repurposed for 'c' (Right), which lands in that same slot.
    chart.update([
      { id: 'a', name: 'Root' },
      { id: 'b', parentId: 'a', name: 'Left' },
      { id: 'c', parentId: 'a', name: 'Right' },
    ])
    await nextFrame()

    expect(document.activeElement).not.toBe(leaf)
    expect(
      Array.from(document.querySelectorAll('[role="treeitem"]')).some((el) =>
        el.textContent?.includes('Leaf'),
      ),
    ).toBe(false)
    chart.destroy()
  })
})

describe('what a keyboard or screen-reader user is left with', () => {
  const mount = (extra: object = {}) => {
    const el = document.createElement('div')
    el.style.cssText = 'width:800px;height:600px'
    document.body.appendChild(el)
    const chart = createKlad(el, {
      data: DATA,
      nodeSize: { w: 120, h: 48 },
      label: (item) => String(item.name ?? ''),
      worker: false,
      ...extra,
    })
    const tree = el.querySelector<HTMLElement>('[role="tree"]')!
    const row = (id: string) => tree.querySelector<HTMLElement>(`[data-orgchart-id="${id}"]`)!
    const stops = () =>
      [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')]
        .filter((r) => r.tabIndex === 0)
        .map((r) => r.dataset.orgchartId)
    const press = (id: string, key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
      row(id).dispatchEvent(event)
      return event
    }
    return { el, chart, tree, row, stops, press }
  }

  it('keeps the tree in the tab order when the tab stop is hidden', async () => {
    const { chart, row, stops } = mount()
    await nextFrame()
    row('d').focus()
    row('d').blur()
    chart.api.collapse('b')
    await nextFrame()
    expect(stops()).toEqual(['b'])
    // Isolated: the first root, the old fallback, is not showing.
    chart.api.isolate('c')
    await nextFrame()
    expect(stops()).toEqual(['c'])
    chart.destroy()
  })

  it('moves focus to the nearest node above when the focused one is hidden or removed', async () => {
    const { chart, row } = mount()
    await nextFrame()
    row('d').focus()
    chart.api.collapse('b')
    await nextFrame()
    expect(document.activeElement).toBe(row('b'))
    chart.api.remove('b')
    await nextFrame()
    expect(document.activeElement).toBe(row('a'))
    chart.destroy()
  })

  it('names the tree', async () => {
    const plain = mount()
    expect(plain.tree.getAttribute('aria-label')).toBe('Tree')
    plain.chart.destroy()
    const named = mount({ ariaLabel: 'Şirket şeması' })
    expect(named.tree.getAttribute('aria-label')).toBe('Şirket şeması')
    named.chart.destroy()
  })

  it('selects with Shift+Space and says what is selected', async () => {
    const { chart, tree, row, press } = mount({ selection: true })
    await nextFrame()
    expect(tree.getAttribute('aria-multiselectable')).toBe('true')
    expect(row('b').getAttribute('aria-selected')).toBe('false')
    press('b', ' ', { shiftKey: true })
    press('c', ' ', { shiftKey: true })
    expect(chart.api.getSelection()).toEqual(['b', 'c'])
    expect(row('b').getAttribute('aria-selected')).toBe('true')
    press('b', ' ', { shiftKey: true })
    expect(chart.api.getSelection()).toEqual(['c'])
    expect(row('b').getAttribute('aria-selected')).toBe('false')
    // Plain Space still opens and closes.
    press('b', ' ')
    await nextFrame()
    expect(row('b').getAttribute('aria-expanded')).toBe('false')
    chart.destroy()
  })

  it('says nothing about selection on a chart without it', async () => {
    const { chart, tree } = mount()
    await nextFrame()
    expect(tree.hasAttribute('aria-multiselectable')).toBe(false)
    expect(tree.querySelector('[aria-selected]')).toBeNull()
    chart.destroy()
  })

  it('leaves alone the keys that do nothing here', async () => {
    const { el, chart, press } = mount()
    await nextFrame()
    for (const event of [
      press('b', 'm'),
      press('b', 'Delete'),
      press('b', 'ArrowLeft', { altKey: true }),
      press('b', 'm', { metaKey: true }),
    ])
      expect(event.defaultPrevented).toBe(false)
    expect(el.querySelector('[role="status"]')!.textContent).toBe('')
    chart.destroy()
  })

  it('reads a branch a filter shows as open, and leaves it with the left arrow', async () => {
    const { chart, row, press } = mount()
    await nextFrame()
    chart.api.collapse('b')
    chart.api.filter((item: { id: string }) => item.id === 'd')
    await nextFrame()
    expect(row('b').getAttribute('aria-expanded')).toBe('true')
    row('b').focus()
    press('b', 'ArrowLeft')
    expect(document.activeElement).toBe(row('a'))
    chart.destroy()
  })

  it('rings the focused node on the canvas for as long as it has focus', async () => {
    // No animation, as under `prefers-reduced-motion`: the flash is not drawn.
    const { el, chart, row } = mount({ animate: false, theme: { selectionStroke: '#ff0000' } })
    const red = () => {
      const canvas = el.querySelector('canvas')!
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      let n = 0
      for (let i = 0; i < data.length; i += 4)
        if (data[i]! > 200 && data[i + 1]! < 60 && data[i + 2]! < 60 && data[i + 3]! > 200) n++
      return n
    }
    await settle()
    expect(red()).toBe(0)
    row('b').focus()
    await settle()
    expect(red()).toBeGreaterThan(200)
    row('b').blur()
    await settle()
    expect(red()).toBe(0)
    chart.destroy()
  })
})

describe('ArrowLeft/ArrowRight structural navigation', () => {
  const rowFor = (name: string): HTMLElement =>
    Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes(name),
    )! as HTMLElement

  it('expands a collapsed node on ArrowRight, and focus survives the rebuild', async () => {
    const chart = make()
    await nextFrame()
    chart.api.collapse('b')
    await nextFrame()
    const left = rowFor('Left')
    left.focus()
    expect(left.getAttribute('aria-expanded')).toBe('false')

    left.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextFrame()

    expect(rowFor('Left').getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(rowFor('Left'))
    chart.destroy()
  })

  it('moves focus to the first child on ArrowRight when already expanded', async () => {
    const chart = make()
    await nextFrame()
    const left = rowFor('Left')
    left.focus()
    expect(left.getAttribute('aria-expanded')).toBe('true')

    left.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextFrame()

    expect(document.activeElement).toBe(rowFor('Leaf'))
    chart.destroy()
  })

  it('collapses an expanded node on ArrowLeft, and focus survives the rebuild', async () => {
    const chart = make()
    await nextFrame()
    const left = rowFor('Left')
    left.focus()
    expect(left.getAttribute('aria-expanded')).toBe('true')

    left.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await nextFrame()

    expect(rowFor('Left').getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(rowFor('Left'))
    chart.destroy()
  })

  it('moves focus to the parent on ArrowLeft when already collapsed', async () => {
    const chart = make()
    await nextFrame()
    chart.api.collapse('b')
    await nextFrame()
    const left = rowFor('Left')
    left.focus()

    left.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await nextFrame()

    expect(document.activeElement).toBe(rowFor('Root'))
    chart.destroy()
  })

  it('does nothing on ArrowLeft at a collapsed root', async () => {
    const chart = make()
    await nextFrame()
    chart.api.collapse('a')
    await nextFrame()
    const root = rowFor('Root')
    root.focus()
    expect(root.getAttribute('aria-expanded')).toBe('false')

    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await nextFrame()

    expect(document.activeElement).toBe(rowFor('Root'))
    expect(rowFor('Root').getAttribute('aria-expanded')).toBe('false')
    chart.destroy()
  })

  it('does nothing on ArrowRight at a leaf', async () => {
    const chart = make()
    await nextFrame()
    const leaf = rowFor('Leaf')
    leaf.focus()
    expect(leaf.hasAttribute('aria-expanded')).toBe(false)

    leaf.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextFrame()

    expect(document.activeElement).toBe(rowFor('Leaf'))
    expect(rowFor('Leaf').hasAttribute('aria-expanded')).toBe(false)
    chart.destroy()
  })
})

describe('roving tabindex', () => {
  it('keeps exactly one row tab-reachable at a time', async () => {
    const chart = make()
    await nextFrame()
    const rows = () => Array.from(document.querySelectorAll('[role="treeitem"]')) as HTMLElement[]

    const zeroCount = () => rows().filter((row) => row.tabIndex === 0).length
    expect(zeroCount()).toBe(1)

    const leaf = rows().find((row) => row.textContent?.includes('Leaf'))!
    leaf.focus()
    expect(zeroCount()).toBe(1)
    expect(leaf.tabIndex).toBe(0)
    for (const row of rows()) {
      if (row !== leaf) expect(row.tabIndex).toBe(-1)
    }
    chart.destroy()
  })

  it('moves the tab stop when focus moves via arrow keys', async () => {
    const chart = make()
    await nextFrame()
    const rows = () => Array.from(document.querySelectorAll('[role="treeitem"]')) as HTMLElement[]
    const root = rows().find((row) => row.textContent?.includes('Root'))!
    root.focus()
    expect(root.tabIndex).toBe(0)

    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    const active = document.activeElement as HTMLElement
    expect(active).not.toBe(root)
    expect(active.tabIndex).toBe(0)
    expect(root.tabIndex).toBe(-1)
    chart.destroy()
  })
})

describe('pooled row reuse', () => {
  function makeTree(ids: string[]) {
    const root = ids[0]!
    const data = ids.map((id, i) => (i === 0 ? { id } : { id, parentId: root }))
    const tree = normalize(data)
    const open = new Uint8Array(tree.count).fill(1)
    const labelOf = (index: number) => tree.indexToId[index]!
    return { tree, open, labelOf }
  }

  function makeA11y(): { host: HTMLElement; a11y: A11yTree } {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const a11y = createA11yTree(host, {
      onActivate() {},
      onFocus() {},
      onMove: () => 'moved' as const,
      onEditKey: () => true as const,
    })
    return { host, a11y }
  }

  it('reuses the same row elements when the tree shape is unchanged', () => {
    const { host, a11y } = makeA11y()
    const { tree, open, labelOf } = makeTree(['a', 'b', 'c'])

    a11y.update(tree, open, labelOf)
    const first = Array.from(host.querySelectorAll('[role="treeitem"]'))

    a11y.update(tree, open, labelOf)
    const second = Array.from(host.querySelectorAll('[role="treeitem"]'))

    expect(second.length).toBe(first.length)
    for (let i = 0; i < first.length; i++) expect(second[i]).toBe(first[i])
    a11y.destroy()
  })

  it('regrows by reclaiming detached rows instead of creating new ones', () => {
    const { host, a11y } = makeA11y()
    const big = makeTree(['a', 'b', 'c', 'd', 'e'])
    a11y.update(big.tree, big.open, big.labelOf)
    const rows = Array.from(host.querySelectorAll('[role="treeitem"]')) as HTMLElement[]
    expect(rows.length).toBe(5)
    // Tag every row so identity survives externally-observable detach/reattach.
    rows.forEach((row, i) => row.setAttribute('data-test-tag', `row-${i}`))

    const small = makeTree(['a', 'b'])
    a11y.update(small.tree, small.open, small.labelOf)
    // Surplus rows are detached, not discarded.
    expect(host.querySelectorAll('[role="treeitem"]').length).toBe(2)

    a11y.update(big.tree, big.open, big.labelOf)
    const regrown = Array.from(host.querySelectorAll('[role="treeitem"]')) as HTMLElement[]
    expect(regrown.length).toBe(5)
    // Same tags in the same slots means the reclaimed elements are the very
    // same objects, not freshly created ones.
    expect(regrown.map((row) => row.getAttribute('data-test-tag'))).toEqual(
      rows.map((row) => row.getAttribute('data-test-tag')),
    )
    a11y.destroy()
  })

  it('writes nothing to the DOM when an update repeats unchanged state', () => {
    const { host, a11y } = makeA11y()
    const { tree, open, labelOf } = makeTree(['a', 'b', 'c'])
    a11y.update(tree, open, labelOf)

    const observer = new MutationObserver(() => {})
    observer.observe(host, {
      attributes: true,
      characterData: true,
      subtree: true,
      childList: true,
    })

    a11y.update(tree, open, labelOf)

    expect(observer.takeRecords().length).toBe(0)
    observer.disconnect()
    a11y.destroy()
  })

  it('omits aria-expanded only for actual leaves after a shape change', () => {
    const { host, a11y } = makeA11y()
    // 'b' starts as a leaf (no children), then gains one.
    const before = normalize([{ id: 'a' }, { id: 'b', parentId: 'a' }])
    const beforeOpen = new Uint8Array(before.count).fill(1)
    a11y.update(before, beforeOpen, (i) => before.indexToId[i]!)
    const bRowBefore = Array.from(host.querySelectorAll('[role="treeitem"]')).find(
      (el) => (el as HTMLElement).dataset.orgchartId === 'b',
    )!
    expect(bRowBefore.hasAttribute('aria-expanded')).toBe(false)

    const after = normalize([{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }])
    const afterOpen = new Uint8Array(after.count).fill(1)
    a11y.update(after, afterOpen, (i) => after.indexToId[i]!)
    const bRowAfter = Array.from(host.querySelectorAll('[role="treeitem"]')).find(
      (el) => (el as HTMLElement).dataset.orgchartId === 'b',
    )!
    expect(bRowAfter.getAttribute('aria-expanded')).toBe('true')
    a11y.destroy()
  })
})

describe('pooled update performance', () => {
  /** A branching-factor-6 tree, the shape a wide org chart actually has. */
  function buildBushy(n: number): { id: string; parentId?: string }[] {
    const data: { id: string; parentId?: string }[] = [{ id: 'root' }]
    let frontier = ['root']
    while (data.length < n && frontier.length > 0) {
      const next: string[] = []
      for (const parentId of frontier) {
        for (let i = 0; i < 6 && data.length < n; i++) {
          const id = `${parentId}.${i}`
          data.push({ id, parentId })
          next.push(id)
        }
      }
      frontier = next
    }
    return data
  }

  it('reports full-population and single-toggle timings for 10,000 nodes', () => {
    const tree = normalize(buildBushy(10_000))
    expect(tree.count).toBe(10_000)
    const labelOf = (i: number) => tree.indexToId[i]!
    const RUNS = 5

    // Same method as the pre-pooling baseline, which measured 15.86ms over
    // five runs (range 14.0–18.8ms): build the tree once, then measure
    // update() populating a mirror
    // from nothing, averaged over several runs. Each run uses its own fresh
    // createA11yTree so every measured call is a cold "populate from
    // nothing" call — the one call in the pooled implementation that still
    // has to create every row, and so the fair like-for-like comparison to
    // what the old implementation did on *every* call.
    let fullTotal = 0
    for (let r = 0; r < RUNS; r++) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const a11y = createA11yTree(host, {
        onActivate() {},
        onFocus() {},
        onMove: () => 'moved' as const,
        onEditKey: () => true as const,
      })
      const open = new Uint8Array(tree.count).fill(1)
      const start = performance.now()
      a11y.update(tree, open, labelOf)
      fullTotal += performance.now() - start
      a11y.destroy()
      host.remove()
    }
    const fullAvg = fullTotal / RUNS

    // The realistic case: an expand/collapse changes exactly one node's open
    // flag and calls update() again. This is where pooling should pay off
    // most, since only that one row's aria-expanded needs a write.
    let diffTotal = 0
    for (let r = 0; r < RUNS; r++) {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const a11y = createA11yTree(host, {
        onActivate() {},
        onFocus() {},
        onMove: () => 'moved' as const,
        onEditKey: () => true as const,
      })
      const open = new Uint8Array(tree.count).fill(1)
      a11y.update(tree, open, labelOf) // first call: populates the mirror
      open[tree.roots[0]!] = 0 // simulate collapsing the root
      const start = performance.now()
      a11y.update(tree, open, labelOf) // second call: the expand/collapse case
      diffTotal += performance.now() - start
      a11y.destroy()
      host.remove()
    }
    const diffAvg = diffTotal / RUNS

    // eslint-disable-next-line no-console
    console.info(`[a11y perf] 10k full population avg/${RUNS}: ${fullAvg.toFixed(3)}ms`)
    // eslint-disable-next-line no-console
    console.info(`[a11y perf] 10k single-toggle update avg/${RUNS}: ${diffAvg.toFixed(3)}ms`)

    // The single-flag diff touches one row; it must be well under a full
    // population of the same tree.
    expect(diffAvg).toBeLessThan(fullAvg)
  })

  it('removes the descendants of a collapsed node from the mirror', async () => {
    // Leaving them in while flipping only aria-expanded makes the mirror
    // contradict itself — a screen reader announces the node as collapsed and
    // then reads the children it just said were hidden.
    const chart = make()
    await nextFrame()
    const names = () => Array.from(document.querySelectorAll('[role="treeitem"]')).map((el) => el.textContent)

    expect(names()).toContain('Leaf')

    chart.api.collapse('b')
    await nextFrame()
    expect(names()).not.toContain('Leaf')
    // The collapsed node itself stays, and says so.
    const left = Array.from(document.querySelectorAll('[role="treeitem"]')).find((el) =>
      el.textContent?.includes('Left'),
    )!
    expect(left.getAttribute('aria-expanded')).toBe('false')

    chart.api.expand('b')
    await nextFrame()
    expect(names()).toContain('Leaf')
    chart.destroy()
  })

  it('keeps arrow navigation consistent with the rows actually present', async () => {
    const chart = make()
    await nextFrame()
    chart.api.collapse('b')
    await nextFrame()

    const rows = Array.from(document.querySelectorAll('[role="treeitem"]')) as HTMLElement[]
    rows[0]!.focus()
    rows[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    await nextFrame()
    // End must land on the last *present* row, never on a hidden descendant.
    expect(document.activeElement).toBe(rows[rows.length - 1])
    chart.destroy()
  })
})

describe('accessibility tree windowing', () => {
  const WINDOW = 100 // must match WINDOW_MAX_ROWS in a11y.ts

  // A wide, shallow tree of ~`n` nodes so all are visible at once.
  function wideTree(n: number) {
    const data: { id: string; parentId?: string; name: string }[] = [{ id: 'r', name: 'r' }]
    let i = 0
    let frontier = ['r']
    while (data.length < n) {
      const next: string[] = []
      for (const p of frontier) {
        for (let c = 0; c < 6 && data.length < n; c++) {
          const id = `n${i++}`
          data.push({ id, parentId: p, name: id })
          next.push(id)
        }
      }
      frontier = next
    }
    return normalize(data)
  }

  function mountA11y(tree: ReturnType<typeof normalize>) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const focused: string[] = []
    const a11y = createA11yTree(container, {
      onActivate: () => {},
      onFocus: (id) => focused.push(id),
      onMove: () => 'moved' as const,
      onEditKey: () => true as const,
    })
    const open = new Uint8Array(tree.count).fill(1)
    a11y.update(tree, open, (idx) => tree.indexToId[idx]!, -1)
    return { container, a11y, tree, open, focused }
  }

  function rows(container: HTMLElement) {
    return Array.from(container.querySelectorAll('[role="treeitem"]')) as HTMLElement[]
  }

  it('caps the DOM at WINDOW_MAX_ROWS for a large tree', () => {
    const { container, a11y } = mountA11y(wideTree(500))
    const attached = rows(container).filter((r) => r.isConnected)
    expect(attached.length).toBe(WINDOW)
    // Among its siblings, most of which are not in the DOM to be counted.
    const place = (r: HTMLElement) => [r.getAttribute('aria-posinset'), r.getAttribute('aria-setsize')]
    expect(place(attached[0]!)).toEqual(['1', '1'])
    expect(place(attached[2]!)).toEqual(['1', '6'])
    a11y.destroy()
  })

  it('leaves a small tree unchanged: full rows, no setsize/posinset', () => {
    const tree = wideTree(20)
    const { container, a11y } = mountA11y(tree)
    const attached = rows(container).filter((r) => r.isConnected)
    // preorder-visible count == tree.count here (all open, all visible)
    expect(attached.length).toBe(tree.count)
    expect(attached[0]!.hasAttribute('aria-setsize')).toBe(false)
    expect(attached[0]!.hasAttribute('aria-posinset')).toBe(false)
    a11y.destroy()
  })

  it('ArrowDown across the window edge re-windows and focuses the next node', () => {
    const { container, a11y, tree, focused } = mountA11y(wideTree(500))
    // Focus the last row currently in the window, then ArrowDown past the edge.
    const attached = rows(container).filter((r) => r.isConnected)
    const lastInWindow = attached[attached.length - 1]!
    const lastId = lastInWindow.dataset.orgchartId!
    lastInWindow.focus()
    lastInWindow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    // The node after lastId in the visible preorder must now be focused and in the DOM.
    const order = tree.order
    // Find preorder index of lastId, then the next visible node's id.
    const idAt = (k: number) => tree.indexToId[order[k]!]!
    let kLast = 0
    for (let k = 0; k < tree.count; k++)
      if (idAt(k) === lastId) {
        kLast = k
        break
      }
    const expectedNextId = idAt(kLast + 1)
    const active = document.activeElement as HTMLElement
    expect(active.dataset.orgchartId).toBe(expectedNextId)
    expect(active.isConnected).toBe(true)
    expect(focused[focused.length - 1]).toBe(expectedNextId)
    a11y.destroy()
  })

  it('End focuses the last visible node, re-windowing to the tail', () => {
    const { container, a11y, tree } = mountA11y(wideTree(500))
    const first = rows(container).filter((r) => r.isConnected)[0]!
    first.focus()
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    const lastVisibleId = tree.indexToId[tree.order[tree.count - 1]!]!
    const active = document.activeElement as HTMLElement
    expect(active.dataset.orgchartId).toBe(lastVisibleId)
    expect(active.isConnected).toBe(true)
    a11y.destroy()
  })

  it('focusNode re-windows to an id outside the current window', () => {
    const { container, a11y, tree } = mountA11y(wideTree(500))
    const targetId = tree.indexToId[tree.order[400]!]! // well past the initial window
    a11y.focusNode(targetId)
    const active = document.activeElement as HTMLElement
    expect(active.dataset.orgchartId).toBe(targetId)
    expect(active.isConnected).toBe(true)
    // DOM still capped.
    expect(rows(container).filter((r) => r.isConnected).length).toBe(WINDOW)
    a11y.destroy()
  })

  it('keeps exactly one row in the tab order (roving tabindex)', () => {
    const { container, a11y } = mountA11y(wideTree(500))
    const tabbable = rows(container).filter((r) => r.isConnected && r.tabIndex === 0)
    expect(tabbable.length).toBe(1)
    a11y.destroy()
  })
})
