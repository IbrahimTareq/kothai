// The one line each entry of the Settings index gives about itself: what it is
// set to, or what needs attention, which outranks it. Pure, so it is testable.
import type { Backups, Jobs, Key, Members, Settings } from '@kothai/api'
import { relTime } from '../util/format.ts'

const some = (n: number, what: string) => `${n.toLocaleString('en')} ${what}${n === 1 ? '' : 's'}`

interface Line {
  text: string
  alert?: true
}

export const settingsLine = {
  ai({ endpoint, catalogue }: Settings, jobs: Jobs | null): Line {
    if (!endpoint.configured) return { text: 'Not connected' }
    const left = jobs ? jobs.waiting + jobs.running : 0
    if (jobs?.failed) return { text: `${some(jobs.failed, 'save')} could not be read`, alert: true }
    if (jobs?.count) return { text: `${some(jobs.count, 'save')} not read yet` }
    if (left) return { text: `Reading ${some(left, 'save')}` }
    const service = catalogue.find(e => e.id === endpoint.providerId)
    return { text: `Connected to ${service?.label ?? endpoint.host ?? 'a service of your own'}` }
  },
  backups({ enabled, files, failure }: Backups): Line {
    if (failure) return { text: `The last backup failed ${relTime(Date.parse(failure.at))}`, alert: true }
    if (!enabled) return { text: 'Automatic backups are off' }
    const latest = files.find(f => f.kind === 'daily')
    return { text: latest ? `Last backup ${relTime(Date.parse(latest.at))}` : 'No backup yet' }
  },
  people: ({ members, invites }: Members): Line => ({
    text:
      members.length > 1
        ? `${members.length} people`
        : invites.length
          ? `${some(invites.length, 'invitation')} sent`
          : 'Only you',
  }),
  keys: (keys: Key[]): Line => ({ text: keys.length ? some(keys.length, 'key') : 'No keys yet' }),
}
