import type { Link, NodeData } from '@klad/core'

/**
 * The datasets behind the examples the documentation is built around: a
 * company, a service map, a shop's categories and a knockout bracket.
 *
 * Written by hand rather than generated. `buildOrg` is right for "does it hold
 * at 600 people"; it is wrong for a chart whose point is WHY two people are
 * joined by a dotted line, which only reads if the people have jobs.
 */

// --- A company -------------------------------------------------------------

type Person = [id: string, parentId: string | null, name: string, title: string]

const PEOPLE: Person[] = [
  ['ceo', null, 'Maya Okafor', 'Chief Executive'],

  ['eng', 'ceo', 'Kenji Tanaka', 'VP Engineering'],
  ['platform', 'eng', 'Lena Novak', 'Platform Lead'],
  ['sre', 'platform', 'Omar Haddad', 'Site Reliability'],
  ['build', 'platform', 'Ivan Reyes', 'Build & Release'],
  ['security', 'platform', 'Clara Weber', 'Security Engineer'],
  ['data', 'platform', 'Ravi Patel', 'Data Engineer'],
  ['apps', 'eng', 'Sofia Costa', 'Apps Lead'],
  ['ios', 'apps', 'Noah Kim', 'iOS Engineer'],
  ['android', 'apps', 'Amara Mensah', 'Android Engineer'],
  ['web', 'apps', 'Felix Lund', 'Web Engineer'],
  ['qa', 'apps', 'Hana Sato', 'QA Engineer'],

  ['design', 'ceo', 'Ines Moreau', 'Head of Design'],
  ['research', 'design', 'Theo Park', 'UX Researcher'],
  ['product-design', 'design', 'Zara Ali', 'Product Designer'],
  ['brand', 'design', 'Emil Berg', 'Brand Designer'],

  ['sales', 'ceo', 'Diego Silva', 'VP Sales'],
  ['emea', 'sales', 'Nadia Rossi', 'EMEA Lead'],
  ['emea-1', 'emea', 'Lucas Dubois', 'Account Executive'],
  ['emea-2', 'emea', 'Elif Kaya', 'Account Executive'],
  ['solutions', 'emea', 'Jonas Fischer', 'Sales Engineer'],
  ['americas', 'sales', 'Malik Hart', 'Americas Lead'],
  ['americas-1', 'americas', 'Ada Nguyen', 'Account Executive'],
  ['americas-2', 'americas', 'Mateo Ortiz', 'Account Executive'],

  ['ops', 'ceo', 'Priya Shah', 'VP Operations'],
  ['people', 'ops', 'Aisha Yilmaz', 'People Partner'],
  ['finance', 'ops', 'Leo Arslan', 'Controller'],
  ['support', 'ops', 'Mei Chen', 'Support Lead'],
  ['support-1', 'support', 'Arjun Rao', 'Support Engineer'],
  ['support-2', 'support', 'Chloe Hart', 'Support Agent'],
]

const HEADS: Record<string, string> = {
  eng: 'Engineering',
  design: 'Design',
  sales: 'Sales',
  ops: 'Operations',
}

/** In the order the heads come in `PEOPLE`, which is the order the chart hands
 * out `theme.palette` — so a card and the line arriving at it agree. */
export const COMPANY_PALETTE = ['#4f7df3', '#e0559f', '#14a38b', '#d9822b'] as const

const COMPANY_COLOUR: Record<string, string> = Object.fromEntries(
  Object.values(HEADS).map((name, i) => [name, COMPANY_PALETTE[i]!]),
)

const reportsTo = new Map(PEOPLE.map(([id, parentId]) => [id, parentId]))

export const COMPANY_DATA: NodeData[] = PEOPLE.map(([id, parentId, name, title]) => ({
  id,
  ...(parentId === null ? {} : { parentId }),
  name,
  title,
  headcount: PEOPLE.filter((each) => each[1] === id).length,
}))

/** Second reporting lines: the ones a tree has nowhere to put. */
const COMPANY_LINKS: Link[] = [
  { from: 'solutions', to: 'platform', label: 'Dotted line', arrow: 'end', color: '#14a38b' },
  { from: 'product-design', to: 'apps', label: 'Works with', arrow: 'both', color: '#e0559f' },
]

/** The same two, and a third between people rather than teams, for the example
 * that is about links and opens the branches they reach into. */
export const MATRIX_LINKS: Link[] = [
  ...COMPANY_LINKS,
  { from: 'qa', to: 'emea-1', label: 'Mentor', arrow: 'both', color: '#8b5cf6' },
]

/**
 * What the buttons over the chart have switched on.
 *
 * Mutable, and read by the option functions below each time the chart asks:
 * `refresh()` re-reads `group` and `links`, so flipping one is a flag and a
 * refresh. Going through `update()` would fold up everything the viewer had
 * opened.
 */
export const companyView = { group: true, links: true, stack: false, sideways: false }

/** One array for the chart's lifetime, filled and emptied in place. */
export const companyLinks: Link[] = [...COMPANY_LINKS]

export function applyCompanyLinks(): void {
  companyLinks.splice(0, companyLinks.length, ...(companyView.links ? COMPANY_LINKS : []))
}

/** Who is in which department right now: the head they end up under. */
const department = new Map<string, string>()

/**
 * Re-reads departments after an edit. `pathTo` is the chart's own answer, root
 * first, so the second entry is the head of department, wherever the person
 * has been dragged to and whether that was a drag or an undo.
 */
export function syncCompanyDepartments(pathTo: (id: string) => string[] | null): void {
  for (const [id] of PEOPLE) {
    const head = pathTo(id)?.[1]
    if (head !== undefined && HEADS[head] !== undefined) department.set(id, HEADS[head])
  }
}

/** Back to how it was hired, for a fresh mount. */
export function resetCompany(): void {
  Object.assign(companyView, { group: true, links: true, stack: false, sideways: false })
  applyCompanyLinks()
  syncCompanyDepartments((id) => {
    const path: string[] = []
    for (let at: string | null = id; at !== null; at = reportsTo.get(at) ?? null) path.unshift(at)
    return path
  })
}
resetCompany()

/** The department of somebody in the company, or `null` for anybody else. */
export function companyDepartment(id: string): string | null {
  return reportsTo.has(id) ? (department.get(id) ?? 'Executive') : null
}

export function companyColour(id: string): string | null {
  return COMPANY_COLOUR[department.get(id) ?? ''] ?? null
}

/** A box starts at each head, and everyone else is in the one around them. So
 * somebody who is dragged across is in the right box in the very layout that
 * moves them: a title on every row would box them alone, under the department
 * they just left, until the next `refresh()`. */
export function companyGroup(id: string): { title: string; fill: string; stroke: string } | null {
  const title = HEADS[id]
  const colour = companyColour(id)
  if (!companyView.group || title === undefined || colour === null) return null
  return { title, fill: `${colour}14`, stroke: `${colour}59` }
}

/** People move between teams; a department does not lose its head, and nobody
 * is dropped in beside the heads. */
export function companyCanMove(ids: string[], parentId: string | null): boolean {
  return parentId !== null && parentId !== 'ceo' && ids.every((id) => HEADS[id] === undefined)
}

// --- A service map ---------------------------------------------------------

type Service = [id: string, parentId: string | null, name: string, kind: string, latency: number]

const SERVICES: Service[] = [
  ['checkout', null, 'checkout', 'web', 210],
  ['cart', 'checkout', 'cart-api', 'service', 34],
  ['cart-redis', 'cart', 'cart-redis', 'cache', 2],
  ['pricing', 'cart', 'pricing', 'service', 18],
  ['promo-db', 'pricing', 'promotions-db', 'postgres', 6],
  ['payments', 'checkout', 'payments-api', 'service', 96],
  ['ledger', 'payments', 'ledger', 'service', 22],
  ['ledger-db', 'ledger', 'ledger-db', 'postgres', 9],
  ['fraud', 'payments', 'fraud-check', 'service', 41],
  ['shipping', 'checkout', 'shipping-api', 'service', 58],
  ['rates', 'shipping', 'carrier-rates', 'external', 180],
  ['stock', 'shipping', 'stock', 'service', 15],
  ['stock-db', 'stock', 'stock-db', 'postgres', 7],
]

export const SERVICE_DATA: NodeData[] = SERVICES.map(([id, parentId, name, kind, latency]) => ({
  id,
  ...(parentId === null ? {} : { parentId }),
  name,
  kind,
  latency,
}))

const dependsFrom = new Map(SERVICES.map(([id, parentId]) => [id, parentId]))

/** What can be taken down from the buttons over the chart. */
export const OUTAGES: { id: string | null; label: string }[] = [
  { id: 'ledger-db', label: 'ledger-db' },
  { id: 'rates', label: 'carrier-rates' },
  { id: 'cart-redis', label: 'cart-redis' },
  { id: null, label: 'All healthy' },
]

/** The failing service and everything that calls it, up to the page. */
const affected = new Set<string>()
let down: string | null = null

export function setOutage(id: string | null): void {
  down = id
  affected.clear()
  for (let at = id; at !== null; at = dependsFrom.get(at) ?? null) affected.add(at)
}
setOutage('ledger-db')

export function currentOutage(): string | null {
  return down
}

export function isAffected(id: string): boolean {
  return affected.has(id)
}

export interface ServiceFields {
  state: 'down' | 'degraded' | 'ok'
  /** What the card says on its right: the latency, or what is wrong. */
  reading: string
}

export function serviceFields(item: NodeData): ServiceFields {
  const id = String(item.id)
  if (id === down) return { state: 'down', reading: 'down' }
  if (affected.has(id)) return { state: 'degraded', reading: 'errors' }
  return { state: 'ok', reading: `${String(item.latency)} ms` }
}

// --- A shop's categories ---------------------------------------------------

/** `[name, products]`, or `[name, subcategories]`. */
type Category = [name: string, contents: number | Category[]]

const SHOP: Category[] = [
  [
    'Kitchen',
    [
      [
        'Cookware',
        [
          ['Frying pans', 64],
          ['Saucepans', 48],
          ['Casseroles', 37],
          ['Woks', 19],
        ],
      ],
      [
        'Coffee & tea',
        [
          ['Espresso machines', 42],
          ['Grinders', 28],
          ['Kettles', 51],
          ['Filters & pods', 133],
        ],
      ],
      [
        'Knives',
        [
          ["Chef's knives", 58],
          ['Bread knives', 17],
          ['Sharpeners', 23],
        ],
      ],
    ],
  ],
  [
    'Garden',
    [
      [
        'Furniture',
        [
          ['Dining sets', 46],
          ['Loungers', 31],
          ['Parasols', 27],
        ],
      ],
      [
        'Tools',
        [
          ['Spades & forks', 39],
          ['Pruning', 52],
          ['Watering', 88],
        ],
      ],
      ['Seeds & bulbs', 412],
    ],
  ],
  [
    'Lighting',
    [
      ['Ceiling lights', 174],
      ['Floor lamps', 69],
      [
        'Bulbs',
        [
          ['LED', 96],
          ['Smart', 34],
          ['Filament', 41],
        ],
      ],
    ],
  ],
  [
    'Bedroom',
    [
      ['Duvets & pillows', 121],
      ['Bed linen', 268],
      ['Mattresses', 44],
    ],
  ],
]

function countProducts(contents: number | Category[]): number {
  return typeof contents === 'number'
    ? contents
    : contents.reduce((sum, [, inner]) => sum + countProducts(inner), 0)
}

/** Every row the "server" has, by parent. The page starts with two levels. */
const CATEGORY_ROWS = new Map<string, NodeData[]>()

export const CATEGORY_ROOTS: NodeData[] = (() => {
  const page: NodeData[] = []
  const walk = (categories: Category[], parentId: string | null, depth: number): void => {
    for (const [name, contents] of categories) {
      const id = parentId === null ? name : `${parentId} / ${name}`
      const row: NodeData = {
        id,
        ...(parentId === null ? {} : { parentId }),
        name,
        products: countProducts(contents),
        more: typeof contents !== 'number',
      }
      if (depth < 2) page.push(row)
      else CATEGORY_ROWS.set(parentId!, [...(CATEGORY_ROWS.get(parentId!) ?? []), row])
      if (typeof contents !== 'number') walk(contents, id, depth + 1)
    }
  }
  walk(SHOP, null, 0)
  return page
})()

/** One request to the "server", slow enough that the loading state shows. */
export function fetchCategories(item: NodeData): Promise<NodeData[]> {
  return new Promise((resolve) => setTimeout(() => resolve(CATEGORY_ROWS.get(String(item.id)) ?? []), 450))
}

// --- A knockout bracket ----------------------------------------------------

type Side = [team: string, goals: number, penalties?: number]
type Match = [id: string, feeds: string | null, round: string, home: Side, away: Side]

/** The 2022 World Cup from the round of sixteen: each match's parent is the
 * match its winner went on to, so the final is the root. */
const MATCHES: Match[] = [
  ['final', null, 'Final', ['Argentina', 3, 4], ['France', 3, 2]],
  ['sf1', 'final', 'Semi-final', ['Argentina', 3], ['Croatia', 0]],
  ['sf2', 'final', 'Semi-final', ['France', 2], ['Morocco', 0]],
  ['qf1', 'sf1', 'Quarter-final', ['Netherlands', 2, 3], ['Argentina', 2, 4]],
  ['qf2', 'sf1', 'Quarter-final', ['Croatia', 1, 4], ['Brazil', 1, 2]],
  ['qf3', 'sf2', 'Quarter-final', ['England', 1], ['France', 2]],
  ['qf4', 'sf2', 'Quarter-final', ['Morocco', 1], ['Portugal', 0]],
  ['r1', 'qf1', 'Round of 16', ['Netherlands', 3], ['United States', 1]],
  ['r2', 'qf1', 'Round of 16', ['Argentina', 2], ['Australia', 1]],
  ['r3', 'qf2', 'Round of 16', ['Japan', 1, 1], ['Croatia', 1, 3]],
  ['r4', 'qf2', 'Round of 16', ['Brazil', 4], ['South Korea', 1]],
  ['r5', 'qf3', 'Round of 16', ['England', 3], ['Senegal', 0]],
  ['r6', 'qf3', 'Round of 16', ['France', 3], ['Poland', 1]],
  ['r7', 'qf4', 'Round of 16', ['Morocco', 0, 3], ['Spain', 0, 0]],
  ['r8', 'qf4', 'Round of 16', ['Portugal', 6], ['Switzerland', 1]],
]

export const BRACKET_DATA: NodeData[] = MATCHES.map(([id, feeds, round, home, away]) => ({
  id,
  ...(feeds === null ? {} : { parentId: feeds }),
  name: `${home[0]} – ${away[0]}`,
  round,
  home,
  away,
}))

export interface MatchSide {
  team: string
  score: string
  won: boolean
}

/** Both sides of a match as a card shows them: penalties in brackets. */
export function matchSides(item: NodeData): [MatchSide, MatchSide] {
  const home = item.home as Side
  const away = item.away as Side
  const total = ([, goals, penalties]: Side): number => goals + (penalties ?? 0) / 100
  const side = (own: Side, other: Side): MatchSide => ({
    team: own[0],
    score: own[2] === undefined ? String(own[1]) : `${own[1]} (${own[2]})`,
    won: total(own) > total(other),
  })
  return [side(home, away), side(away, home)]
}

/** Whether a team played in both ends of a connector: its way to the final. */
export function champions(item: NodeData): boolean {
  return matchSides(item).some((side) => side.team === 'Argentina')
}
