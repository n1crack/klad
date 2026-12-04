/**
 * Dev-only data states for stress-testing the cards: the realistic worst case
 * for every field an org-chart card renders, plus the empty, single-node and
 * large-org shapes that a two-state toggle cannot show.
 *
 * The demo org is short, tidy names and titles all the way down, which is
 * exactly the data every card looks good with. This swaps it AT THE DATA BOUNDARY — the
 * arrays `buildOrg` hands to the examples — so the cards are tested as they
 * are, not as edited for the test. Picked with `?data=…` and the switch at the
 * bottom of the page; neither exists in a production build.
 */
import type { Options } from '@klad/core'

type NodeItem = Options['data'][number]

export type DataState = 'demo' | 'worst' | 'empty' | 'one' | 'huge'

export const DATA_STATES: { value: DataState; label: string }[] = [
  { value: 'demo', label: 'Demo data' },
  { value: 'worst', label: 'Worst case' },
  { value: 'empty', label: 'Empty' },
  { value: 'one', label: 'One' },
  { value: 'huge', label: '1,284 people' },
]

/** The state the URL asks for, or `demo` — always `demo` outside `pnpm dev`. */
export const DATA_STATE: DataState = (() => {
  if (!import.meta.env.DEV || typeof window === 'undefined') return 'demo'
  const asked = new URLSearchParams(window.location.search).get('data')
  return DATA_STATES.some((state) => state.value === asked) ? (asked as DataState) : 'demo'
})()

/** How many people the `huge` state asks `buildOrg` for. */
export const HUGE_ORG = 1284

/**
 * `[name, title]` for the people at the top of the chart, in the order
 * `buildOrg` numbers them — so the CEO and the first levels, which are what is
 * on screen, each carry a different failure rather than all of them stacking
 * into one card. `undefined` is a missing field (a vacancy has no name; plenty
 * of directories have no title for somebody).
 */
const PEOPLE: [name: string | undefined, title: string | undefined][] = [
  ['Aleksandra Wiśniewska-Kowalczyk', 'Chief Executive Officer & Co-Founder'],
  ['Christopher Alexander Montgomery III', 'Senior Product Design Engineer, Platform Infrastructure'],
  ['Jo', 'VP'],
  ['Đặng Thị Ngọc Hân', 'Kundenzufriedenheitsbeauftragte'],
  ['王秀英', '工程经理'],
  ['نور الهدى عبد الرحمن', 'مديرة المبيعات الإقليمية'],
  ['🦊 Fox', undefined],
  ['👩🏽‍💻 Priya Raghunathan-Venkataraman', 'Staff Engineer'],
  [undefined, 'Head of Data (open role)'],
  ['María José de la Cruz y Fernández', 'Directora de Operaciones Comerciales para Latinoamérica'],
  ['dana', 'intern'],
  ['  Sam   Lee ', 'Engineering Manager\nInterim'],
  ["Seán O'Brien-Ó Súilleabháin", 'R&D <Platform> **Core**'],
  ['Konstantin Oberhauser-Wettstein', 'Paramètres de confidentialité et de sécurité'],
  ['Ólafur Darri Ólafsson', 'Designer'],
  ['J', 'QA'],
  ['bartholomew.fitzgerald@northwind-industries-holdings.example.com', undefined],
  ['Jo', 'Account Executive'],
]

/**
 * The same tree, rewritten with worst-case people. Ids, parents, departments
 * and headcounts are kept as they are, so every example that reasons about the
 * structure (branch colours, `canMove`, filtering) still works on it; only the
 * values a card PRINTS change. Past the hand-picked list the names cycle, which
 * is also realistic: two people called Jo in one org is the normal case.
 */
export function worstCase(data: NodeItem[]): NodeItem[] {
  return data.map((item, index) => {
    const [name, title] = PEOPLE[index % PEOPLE.length]!
    const { name: _name, title: _title, ...rest } = item
    return {
      ...rest,
      ...(name !== undefined ? { name } : {}),
      ...(title !== undefined ? { title } : {}),
    }
  })
}

/** `data` reshaped for `state`: the full tree, nothing, just its root, or rewritten. */
export function forDataState(data: NodeItem[], state: DataState = DATA_STATE): NodeItem[] {
  switch (state) {
    case 'worst':
      return worstCase(data)
    case 'empty':
      return []
    case 'one':
      return data.filter((item) => item.parentId === undefined).map((item) => ({ ...item, headcount: 0 }))
    default:
      return data
  }
}

/**
 * The switch: a plain segmented control pinned to the bottom of the viewport.
 * It is chrome for the test, not part of the design under test — hence inline
 * styles and no tokens. A change reloads, because the data is read once at
 * module load the same way the real arrays are; the URL keeps the choice.
 */
export function mountDataStateSwitch(): void {
  if (!import.meta.env.DEV) return
  const bar = document.createElement('div')
  bar.setAttribute('role', 'radiogroup')
  bar.setAttribute('aria-label', 'Data under test')
  bar.dataset.devOnly = ''
  Object.assign(bar.style, {
    position: 'fixed',
    left: '50%',
    bottom: '12px',
    transform: 'translateX(-50%)',
    zIndex: '2147483647',
    display: 'flex',
    gap: '2px',
    padding: '3px',
    borderRadius: '9px',
    background: '#e5e7eb',
    boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
    font: '12px/1 system-ui, sans-serif',
    maxWidth: 'calc(100vw - 16px)',
    overflowX: 'auto',
  })
  for (const state of DATA_STATES) {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'radio')
    const active = state.value === DATA_STATE
    button.setAttribute('aria-checked', String(active))
    button.textContent = state.label
    Object.assign(button.style, {
      border: '0',
      borderRadius: '6px',
      padding: '6px 10px',
      whiteSpace: 'nowrap',
      cursor: 'pointer',
      font: 'inherit',
      color: '#111827',
      background: active ? '#ffffff' : 'transparent',
      boxShadow: active ? '0 1px 2px rgba(0,0,0,0.2)' : 'none',
    })
    button.onclick = () => {
      const url = new URL(window.location.href)
      if (state.value === 'demo') url.searchParams.delete('data')
      else url.searchParams.set('data', state.value)
      window.location.assign(url)
    }
    bar.append(button)
  }
  document.body.append(bar)
}
