// The one line each row of Settings gives about itself: how it stands, or what
// needs attention, which outranks it. As the web's (domain/settingsLine.ts).
import type { Backups, Jobs, Settings } from '@kothai/api'
import { when } from './when.ts'

export const saves = (n: number) => `${n.toLocaleString('en')} save${n === 1 ? '' : 's'}`

function since(iso: string, now?: number) {
  const at = when(iso, now)
  return at === 'now' ? 'just now' : /^\d+[mhd]$/.test(at) ? `${at} ago` : `on ${at}`
}

// `offer` is what a press does here; without one it opens on the web.
export function aiLine({ endpoint, catalogue }: Settings, jobs?: Jobs): { text: string; offer?: 'retry' | 'read' } {
  if (!endpoint.configured) return { text: 'Not connected' }
  if (jobs?.failed) return { text: `${saves(jobs.failed)} could not be read. Tap to try again`, offer: 'retry' }
  const left = jobs ? jobs.waiting + jobs.running : 0
  if (left) return { text: `Reading ${saves(left)}` }
  if (jobs?.count) return { text: `${saves(jobs.count)} not read yet. Tap to read them`, offer: 'read' }
  const service = catalogue.find(e => e.id === endpoint.providerId)
  return { text: `Connected to ${service?.label ?? endpoint.host ?? 'a service of your own'}` }
}

// Asked before reading what was saved without AI, which is paid for.
export function readingCost({ count, estimate: { costUsd, minutes } }: Jobs): string {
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
  return `Your AI service gives ${saves(count)} a title, a summary and tags.${cost ? `${cost}${time}.` : ' It may charge for this.'}`
}

export function backupsLine({ enabled, files, failure }: Backups, now?: number): string {
  if (failure) return `The last backup failed ${since(failure.at, now)}`
  if (!enabled) return 'Automatic backups are off'
  const latest = files.find(f => f.kind === 'daily')
  return latest ? `Last backup ${since(latest.at, now)}` : 'No backup yet'
}

export const daysLeft = (days: number) =>
  days < 1 ? 'Less than a day left' : days === 1 ? '1 day left' : `${days} days left`
