// The ai_usage table: one row per model call attempt, for Settings' usage
// panel. Storage only — what to record and how a call is labelled live in
// apps/server/ai/usage.ts, so this module never reaches into apps/server/ai/.
import type { SQLOutputValue } from 'node:sqlite'
import { db } from './open.ts'

export interface UsageRow {
  at: number
  step: string
  trigger: string
  // Rows from before the on-device provider was removed say 'local'; every
  // row written since says 'remote'.
  provider: 'local' | 'remote'
  model: string
  ok: boolean
  status: number | null
  inputTokens: number | null
  outputTokens: number | null
  cachedTokens: number | null
  reasoningTokens: number | null
  costUsd: number | null
  ms: number
}

export interface UsageGroup {
  key: string
  calls: number
  failed: number
  inputTokens: number | null
  outputTokens: number | null
  cachedTokens: number | null
  reasoningTokens: number | null
  costUsd: number | null
  costUnknownCalls: number
  ms: number
}

export function insertUsage(userId: string, r: UsageRow): void {
  db()
    .prepare(
      `INSERT INTO ai_usage (user_id, at, step, triggered_by, provider, model, ok, status, input_tokens, output_tokens,
      cached_tokens, reasoning_tokens, cost_usd, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      r.at,
      r.step,
      r.trigger,
      r.provider,
      r.model,
      r.ok ? 1 : 0,
      r.status,
      r.inputTokens,
      r.outputTokens,
      r.cachedTokens,
      r.reasoningTokens,
      r.costUsd,
      Math.round(r.ms),
    )
}

// SQLite's SUM over values that are all NULL is NULL, which is exactly "not
// reported". It is kept as null rather than read as 0, so a provider that
// sends no usage block never makes the panel's totals look complete.
// cost_unknown counts successful remote calls that carried no price: the
// panel shows those next to the summed cost instead of passing the sum off as
// the whole bill.
const AGGREGATES = `COUNT(*) AS calls, SUM(1 - ok) AS failed,
  SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
  SUM(cached_tokens) AS cached_tokens, SUM(reasoning_tokens) AS reasoning_tokens,
  SUM(cost_usd) AS cost_usd,
  SUM(CASE WHEN provider = 'remote' AND ok = 1 AND cost_usd IS NULL THEN 1 ELSE 0 END) AS cost_unknown,
  SUM(ms) AS ms`

const count = (v: SQLOutputValue | undefined): number => (typeof v === 'number' ? v : 0)
const sum = (v: SQLOutputValue | undefined): number | null => (typeof v === 'number' ? v : null)

function group(key: string, r: Record<string, SQLOutputValue> | undefined): UsageGroup {
  return {
    key,
    calls: count(r?.calls),
    failed: count(r?.failed),
    inputTokens: sum(r?.input_tokens),
    outputTokens: sum(r?.output_tokens),
    cachedTokens: sum(r?.cached_tokens),
    reasoningTokens: sum(r?.reasoning_tokens),
    costUsd: sum(r?.cost_usd),
    costUnknownCalls: count(r?.cost_unknown),
    ms: count(r?.ms),
  }
}

export function summariseUsage(userId: string, sinceMs: number) {
  const by = (column: 'step' | 'triggered_by') =>
    db()
      .prepare(
        `SELECT ${column} AS key, ${AGGREGATES} FROM ai_usage WHERE user_id = ? AND at >= ? GROUP BY ${column} ORDER BY ms DESC`,
      )
      .all(userId, sinceMs)
      .map(r => group(String(r.key), r))
  return {
    totals: group(
      'all',
      db().prepare(`SELECT ${AGGREGATES} FROM ai_usage WHERE user_id = ? AND at >= ?`).get(userId, sinceMs),
    ),
    byStep: by('step'),
    byTrigger: by('triggered_by'),
  }
}

export function pruneUsage(beforeMs: number): void {
  db().prepare('DELETE FROM ai_usage WHERE at < ?').run(beforeMs)
}

// What one successful call of a step has cost lately with this model, to say
// what many more would. Null until it has run. The cost alone is null when the
// provider does not report one.
export function averageCall(
  userId: string,
  step: string,
  model: string,
): { costUsd: number | null; ms: number } | null {
  const r = db()
    .prepare(
      'SELECT avg(cost_usd) AS cost, avg(ms) AS ms FROM ai_usage WHERE user_id = ? AND step = ? AND model = ? AND ok = 1',
    )
    .get(userId, step, model)
  return typeof r?.ms === 'number' ? { costUsd: sum(r.cost), ms: r.ms } : null
}
