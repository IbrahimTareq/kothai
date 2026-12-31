// The one line each row of Settings gives about itself: how it stands, or what
// needs attention, which outranks it. As the web's (domain/settingsLine.ts).
import type { Backups, Jobs, Key, Settings } from '@kothai/api'
import { when } from './when.ts'

export const saves = (n: number) => `${n.toLocaleString('en')} save${n === 1 ? '' : 's'}`

function since(iso: string, now?: number) {
  const at = when(iso, now)
  return at === 'now' ? 'just now' : /^\d+[mhd]$/.test(at) ? `${at} ago` : `on ${at}`
}

export function aiLine({ endpoint, catalogue }: Settings, jobs?: Jobs): string {
  if (!endpoint.configured) return 'Not connected'
  if (jobs?.failed) return `${saves(jobs.failed)} could not be read`
  const left = jobs ? jobs.waiting + jobs.running : 0
  if (left) return `Reading ${saves(left)}`
  if (jobs?.count) return `${saves(jobs.count)} not read yet`
  const service = catalogue.find(e => e.id === endpoint.providerId)
  return `Connected to ${service?.label ?? endpoint.host ?? 'a service of your own'}`
}

export const keysLine = (keys: Key[]) => `${keys.length} key${keys.length === 1 ? '' : 's'}`

// "Save only, used 3h ago", under a key's name.
export const SCOPE_NAMES: Record<Key['scope'], string> = {
  save: 'Save only',
  full: 'Full access',
  mcp: 'Assistant',
}
export const keyLine = ({ scope, lastUsedAt }: Key, now?: number) =>
  `${SCOPE_NAMES[scope]}, ${lastUsedAt ? `used ${since(lastUsedAt, now)}` : 'never used'}`

// Asked before reading what was saved without AI, which is paid for.
export function readingCost(jobs: Jobs, old = false): string {
  const { costUsd, minutes } = (old ? jobs.oldEstimate : jobs.estimate) ?? { costUsd: null, minutes: null }
  const cost =
    costUsd === null
      ? ''
      : costUsd < 0.01
        ? ' It should cost less than $0.01'
        : ` It should cost about $${costUsd.toFixed(2)}`
  const time =
    minutes === null
      ? ''
      : ` and take about ${minutes < 90 ? `${Math.max(1, Math.round(minutes))} min` : `${Math.round(minutes / 60)} hours`}`
  const does = old
    ? `Your AI service reads ${saves(jobs.old ?? 0)} once and lists the places, links, recipes, books, films and products they name.`
    : `Your AI service gives ${saves(jobs.count)} a title, a summary and tags.`
  return `${does}${cost ? `${cost}${time}.` : ' It may charge for this.'}`
}

export function backupsLine({ enabled, files, failure }: Backups, now?: number): string {
  if (failure) return `The last backup failed ${since(failure.at, now)}`
  if (!enabled) return 'Automatic backups are off'
  const latest = files.find(f => f.kind === 'daily')
  return latest ? `Last backup ${since(latest.at, now)}` : 'No backup yet'
}

export const daysLeft = (days: number) =>
  days < 1 ? 'Less than a day left' : days === 1 ? '1 day left' : `${days} days left`
