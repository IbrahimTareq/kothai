// What the AI did and cost over 30 days, in words. The names are the web's
// (apps/web/components/settings/AiActivity.tsx).
import type { UsageGroup } from '@kothai/api'

const STEPS: Record<string, string> = {
  classify: 'Classify',
  extract: 'Reading saves',
  vision: 'Picture descriptions',
  embed: 'Embeddings',
  'tag-embed': 'Tag matching',
  answer: 'Ask answers',
  points: 'Key points',
  rerank: 'Ranking results',
  plan: 'Reading questions',
  sort: 'Sorting into spaces',
  transcribe: 'Transcripts',
  other: 'Other',
}
const TRIGGERS: Record<string, string> = {
  save: 'New saves',
  restore: 'Restored from the trash',
  import: 'Imports',
  sort: 'Sort my saves',
  retag: 'Re-tag one note',
  'retag-all': 'Re-tag everything',
  backlog: 'Reading saved items',
  opened: 'Opening older saves',
  recovery: 'Outage recovery',
  boot: 'Startup',
  reembed: 'Re-embedding',
  'tag-edit': 'Tag edits',
  ask: 'Ask',
  search: 'Search',
  transcribe: 'Transcribe button',
  other: 'Other',
}
export const groupName = (by: 'step' | 'trigger', key: string) => (by === 'step' ? STEPS : TRIGGERS)[key] ?? key

const calls = (n: number) => `${n.toLocaleString('en')} call${n === 1 ? '' : 's'}`

// The bill, and how much of it nobody priced: a partial one must not read as the whole.
export function usageLine({ calls: n, costUsd, costUnknownCalls }: UsageGroup): string {
  if (!n) return 'No AI calls in the last 30 days'
  const said = `${calls(n)} in the last 30 days`
  if (costUsd === null) return said
  const rest = costUnknownCalls ? `, not counting ${costUnknownCalls.toLocaleString('en')} without a price` : ''
  return `${said}. They cost $${costUsd.toFixed(2)}${rest}`
}

const tokens = (n: number | null) =>
  n === null ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n)
const time = (ms: number) =>
  ms >= 3_600_000
    ? `${(ms / 3_600_000).toFixed(1)} h`
    : ms >= 60_000
      ? `${(ms / 60_000).toFixed(1)} min`
      : `${(ms / 1000).toFixed(1)} s`

export const groupLine = (g: UsageGroup) =>
  `${calls(g.calls)}${g.failed ? `, ${g.failed} failed` : ''} · ${tokens(g.inputTokens)} in, ${tokens(g.outputTokens)} out · ${time(g.ms)}`

export function groupCost(g: UsageGroup): string {
  if (g.costUsd === null) return '—'
  const sum = `$${g.costUsd < 0.01 ? g.costUsd.toFixed(4) : g.costUsd.toFixed(2)}`
  return g.costUnknownCalls ? `${sum} + ${g.costUnknownCalls} unpriced` : sum
}
