// What the AI has been doing, as rows of Settings' AI page: the background
// reading, re-tagging everything, and what 30 days of model calls came to.
import { useEffect, useState } from 'react'
import { SettingsFold, SettingsRow, RowStatus } from './SettingsRow'
import { Icon } from '../icons'
import { API, apiError } from '../../data/api'
import { workStatus } from '../../domain/workStatus'
import type { Jobs, Usage, UsageGroup } from '@kothai/api'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'
import { Segmented } from '../../ui/Segmented'

export function AiActivity({ nudge }: { nudge: number }) {
  // Bumped after a re-tag is queued, so the reading row re-reads at once
  // rather than waiting for a poll it isn't running.
  const [queued, setQueued] = useState(0)
  return (
    <>
      <EnrichmentRow nudge={nudge + queued} />
      <RetagRow onQueued={() => setQueued(n => n + 1)} />
      <UsageRow />
    </>
  )
}

// Settings row for background work (apps/server/core/db/jobs.ts): how much is
// left, what failed and can be tried again, and how many items were saved
// before there was an AI model to read them.
//
// It replaced a banner that appeared only right after a role was switched on.
// Notes an endpoint outage left on their heuristic titles never raised it, so
// nothing on screen said they were still owed a pass.
// Polled only while a run is going. An idle queue changes only when something
// queues work, and Settings says so by bumping `nudge`.
const POLL_MS = 3000

function EnrichmentRow({ nudge }: { nudge: number }) {
  const [p, setP] = useState<Jobs | null>(null)
  const [tick, setTick] = useState(0)
  const [starting, setStarting] = useState(false)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () =>
      API.jobs()
        .then(next => {
          if (!live) return
          setP(next)
          setError(null)
          if (next.waiting + next.running > 0) timer = setTimeout(read, POLL_MS)
        })
        .catch(e => {
          if (!live) return
          // Polling stops here, so a kept "Working: 3 left" would sit frozen
          // under the error as if the run were still being watched.
          setP(null)
          setError(apiError(e, 'Could not read the background work. Is the server reachable?'))
        })
    read()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [nudge, tick])

  const start = async (what: () => Promise<unknown>) => {
    setStarting(true)
    setError(null)
    try {
      await what()
      setTick(t => t + 1)
    } catch (e) {
      setError(apiError(e, 'Couldn’t start that. Check the server and try again.'))
    }
    setStarting(false)
  }

  const price = p?.oldEstimate?.costUsd
  return (
    <>
      <SettingsRow
        title="New saves"
        icon={<Icon name="spark" size={18} />}
        tip="Each save is titled, tagged and made searchable in the background. This says how far that has come."
        desc={<span role="status">{p ? workStatus(p) : 'Titled, tagged and made searchable in the background.'}</span>}
        action={
          p &&
          p.failed + p.count > 0 && (
            <>
              {p.failed > 0 && (
                <Button onClick={() => start(API.retryJobs)} disabled={starting}>
                  Try failed again
                </Button>
              )}
              {p.count > 0 && (
                <Button onClick={() => start(() => API.readSaved())} disabled={starting}>
                  {starting ? 'Starting…' : 'Read them now'}
                </Button>
              )}
            </>
          )
        }
      >
        {error && <RowStatus tone="error">{error}</RowStatus>}
      </SettingsRow>
      {p?.old ? (
        <SettingsRow
          title="Older saves"
          icon={<Icon name="history" size={18} />}
          tip="Saved before Kothai looked for what a post names, like the places in a travel video."
          desc={`${p.old.toLocaleString('en')} not checked for the places, links and recipes they name. One that looks to name some is when you open it.`}
          action={!asking && <Button onClick={() => setAsking(true)}>Check all…</Button>}
        >
          {asking && (
            <div className="settings-row-extra">
              <Confirm
                question={`Your AI service reads each once, in the background.${price ? ` It should cost about $${Math.max(price, 0.01).toFixed(2)}.` : ' It may charge for this.'}`}
                confirmLabel="Check them"
                busyLabel="Starting…"
                busy={starting}
                onConfirm={() => start(() => API.readSaved(true)).then(() => setAsking(false))}
                onCancel={() => setAsking(false)}
              />
            </div>
          )}
        </SettingsRow>
      ) : null}
    </>
  )
}

function RetagRow({ onQueued }: { onQueued: () => void }) {
  // Note count for the confirmation, from /api/v1/status.
  const [noteCount, setNoteCount] = useState<number | null>(null)
  const [retagArmed, setRetagArmed] = useState(false)
  const [retagging, setRetagging] = useState(false)
  const [retagQueued, setRetagQueued] = useState<number | null>(null)
  const [retagError, setRetagError] = useState<string | null>(null)
  useEffect(() => {
    API.status()
      .then(s => setNoteCount(s.count))
      .catch(() => {})
  }, [])

  // Re-tag everything. Deliberately two-step: it re-runs the language model
  // over every saved note, which on a real library is hours of background work
  // and cannot be called back once queued. The count comes from the server so
  // the confirmation states what actually happened rather than what the client
  // guessed.
  const retagAll = async () => {
    if (retagging) return
    setRetagging(true)
    setRetagError(null)
    setRetagQueued(null)
    try {
      const { queued } = await API.relabelAll()
      setRetagQueued(queued)
      setRetagArmed(false)
      onQueued()
    } catch (e) {
      setRetagError(apiError(e, 'Could not start re-tagging.'))
    }
    setRetagging(false)
  }

  return (
    <SettingsRow
      title="Re-tag everything"
      icon={<Icon name="retag" size={18} />}
      tip="Worth doing after you switch to a better model. Every save is read again, which your AI service may charge for. Tags you edited are kept."
      desc="Rebuild every title, summary and tag."
      action={
        !retagArmed && (
          <Button
            onClick={() => {
              setRetagArmed(true)
              setRetagError(null)
              setRetagQueued(null)
            }}
            disabled={retagging}
          >
            Re-tag…
          </Button>
        )
      }
    >
      {retagArmed && (
        <div className="settings-row-extra">
          {/* Neutral, not danger: it rebuilds derived metadata rather
              than destroying anything. */}
          <Confirm
            question={
              <>
                Re-tag{' '}
                {noteCount === null ? (
                  'every saved note'
                ) : (
                  <>
                    all <b>{noteCount}</b> note{noteCount === 1 ? '' : 's'}
                  </>
                )}
                ? Tags you edited by hand are kept. It runs in the background and can’t be stopped once it starts.
              </>
            }
            confirmLabel="Yes, re-tag everything"
            busyLabel="Starting…"
            busy={retagging}
            onConfirm={retagAll}
            onCancel={() => setRetagArmed(false)}
          />
        </div>
      )}
      {retagQueued !== null && (
        <RowStatus>
          Queued {retagQueued} note{retagQueued === 1 ? '' : 's'}. They’ll re-tag in the background. You can keep using
          the app.
        </RowStatus>
      )}
      {retagError && <RowStatus tone="error">{retagError}</RowStatus>}
    </SettingsRow>
  )
}

// AI USAGE — where model time and money went over the last 30 days, by step
// (classify, extract, …) or by what set the work off (a save, an import, a
// re-tag …). Before this every figure was an estimate from list prices: the
// app recorded nothing about the calls it made.
//
// Cost is shown only as the endpoint reported it (OpenRouter does). Calls
// that came back without a price are counted next to the sum, not left out of
// it silently, so a partial bill never reads as the whole one.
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

const tokens = (n: number | null) =>
  n === null ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n)
const time = (ms: number) =>
  ms >= 3_600_000
    ? `${(ms / 3_600_000).toFixed(1)} h`
    : ms >= 60_000
      ? `${(ms / 60_000).toFixed(1)} min`
      : `${(ms / 1000).toFixed(1)} s`
function cost(g: UsageGroup) {
  if (g.costUsd === null) return '—'
  const sum = `$${g.costUsd < 0.01 ? g.costUsd.toFixed(4) : g.costUsd.toFixed(2)}`
  return g.costUnknownCalls ? `${sum} + ${g.costUnknownCalls} unpriced` : sum
}

// The folded row's sentence: the bill, and how much of it nobody priced.
function spent({ calls, costUsd, costUnknownCalls }: UsageGroup) {
  const said = `${calls.toLocaleString('en')} AI call${calls === 1 ? '' : 's'} in the last 30 days`
  if (costUsd === null) return `${said}.`
  const rest = costUnknownCalls ? `, not counting ${costUnknownCalls.toLocaleString('en')} without a price` : ''
  return `${said}. They cost $${costUsd.toFixed(2)}${rest}.`
}

function UsageRow() {
  const [data, setData] = useState<Usage | null>(null)
  const [by, setBy] = useState<'step' | 'trigger'>('step')
  useEffect(() => {
    API.usage()
      .then(setData)
      .catch(() => setData(null))
  }, [])

  const groups = data ? (by === 'step' ? data.byStep : data.byTrigger) : []
  const names = by === 'step' ? STEPS : TRIGGERS

  const about = {
    title: 'Usage',
    icon: <Icon name="usage" size={18} />,
    tip: 'Each time Kothai asked an AI model for something, and what the service said it cost. Some give no price.',
  }

  if (!data) return null
  if (!data.totals.calls) return <SettingsRow {...about} desc="No AI calls in the last 30 days." />
  return (
    <SettingsFold {...about} desc={spent(data.totals)}>
      <Segmented
        className="usage-by"
        label="Break usage down by"
        value={by}
        onChange={setBy}
        options={[
          { value: 'step', label: 'By step' },
          { value: 'trigger', label: 'By trigger' },
        ]}
      />
      <div className="usage-scroll">
        <table className="usage-table">
          <thead>
            <tr>
              <th scope="col">{by === 'step' ? 'Step' : 'Trigger'}</th>
              <th scope="col">Calls</th>
              <th scope="col">Tokens in / out</th>
              <th scope="col">Time</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(g => (
              <tr key={g.key}>
                <th scope="row">{names[g.key] ?? g.key}</th>
                <td>
                  {g.calls}
                  {g.failed > 0 && <span className="usage-failed"> ({g.failed} failed)</span>}
                </td>
                <td>
                  {tokens(g.inputTokens)} / {tokens(g.outputTokens)}
                </td>
                <td>{time(g.ms)}</td>
                <td>{cost(g)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SettingsFold>
  )
}
