// The jobs an AI service does, and what Settings says of each: the web's rules
// (apps/web/components/settings/ConnectionPanel.tsx and AdvancedAi.tsx).
import type { Settings } from '@kothai/api'
import type { IconName } from '../ui/Icon'

export type Role = 'llm' | 'vision' | 'embed' | 'speech'
export type Job = Exclude<Role, 'llm'> // what can go to a service of its own

const JOBS: { role: Role; title: string; model: string; icon: IconName; lacks: string }[] = [
  {
    role: 'llm',
    title: 'Reading and answers',
    model: 'Language model',
    icon: 'article',
    lacks: 'Nothing you save is read or filed.',
  },
  {
    role: 'vision',
    title: 'Pictures',
    model: 'Vision model',
    icon: 'photo',
    lacks: 'Pictures are saved, but not described.',
  },
  {
    role: 'embed',
    title: 'Search by meaning',
    model: 'Embedding model',
    icon: 'search',
    lacks: 'Ask only matches words right now.',
  },
  {
    role: 'speech',
    title: 'Transcripts',
    model: 'Speech model',
    icon: 'audio',
    lacks: 'Only videos with captions get one.',
  },
]

const mainService = (cfg: Settings) => cfg.catalogue.find(s => s.id === cfg.endpoint.providerId)

export const serviceName = (cfg: Settings) => mainService(cfg)?.label ?? cfg.endpoint.host ?? 'A service of your own'

const serves = (service: Settings['catalogue'][number], job?: Job) =>
  job === 'embed' ? service.servesEmbeddings : job === 'speech' ? service.servesSpeech : true

/** Services whose key would do this job, or everything when none is named. */
export const servicesFor = (cfg: Settings, job?: Job) => cfg.catalogue.filter(s => s.needsKey && serves(s, job))

export interface JobState {
  role: Role
  title: string
  model: string
  icon: IconName
  detail: string
  // The job no service does, that one can be added for. Reading always has one,
  // and pictures go wherever it goes.
  add?: Job
}

export function jobsOf(cfg: Settings): JobState[] {
  return (
    JOBS
      // A server from before transcripts has no speech to speak of.
      .filter(({ role }) => cfg.endpoints[role])
      .map(({ lacks, ...job }) => {
        const { role } = job
        const model = cfg.envModels[role] ?? cfg.models[role]
        const served = cfg.endpoints[role].configured
        if (served && model) return { ...job, detail: model }
        const why = served
          ? 'Name a model for this under Advanced.'
          : `${mainService(cfg)?.label ?? 'Your service'} can’t do this.`
        const add = !served && cfg.source !== 'env' && (role === 'embed' || role === 'speech') ? role : undefined
        return { ...job, detail: `${lacks} ${why}${add ? ' Tap to add a service' : ''}`, add }
      })
  )
}

export function whereLine(cfg: Settings, job: Job): string {
  const { configured, host, inherited } = cfg.endpoints[job]
  if (!configured) return 'Off'
  return inherited ? `Done by ${serviceName(cfg)}` : `Done by ${host || 'a service of its own'}`
}

// Only when the main service can do it: for the others, going back to it is
// turning the job off.
export function canGoBack(cfg: Settings, job: Job): boolean {
  const main = mainService(cfg)
  return !cfg.endpoints[job].inherited && (!main || serves(main, job))
}

// What connecting sets off, said before it is done. A new main service only
// indexes everything again when search goes with it, which it cannot on Claude,
// that has none.
export function indexWarning(cfg: Settings, job?: Job): string | null {
  if (job === 'embed')
    return 'Kothai will index everything you’ve saved, in the background. Ask keeps matching words until it’s done.'
  const main = mainService(cfg)
  const noSearch = main && !serves(main, 'embed') && !cfg.endpoints.embed.configured
  return !job && cfg.endpoint.configured && !noSearch && cfg.endpoints.embed.inherited
    ? 'A different service indexes everything you have saved again, in the background. Ask finds things by their words until that is done.'
    : null
}
