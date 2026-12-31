// CONNECTION — which AI service Kothai uses, changing or leaving it, and what does
// each job, with a way to add a service for one that nothing does. An address of
// your own, moving a job elsewhere and the model names are in AdvancedAi.
import { useEffect, useState } from 'react'
import { SettingsRow, RowStatus } from './SettingsRow'
import { KeyField } from './KeyField'
import { API, apiError } from '../../data/api'
import type { Connected, Settings } from '@kothai/api'
import { modelMark } from '../../domain/modelMark'
import { Icon } from '../icons'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'

// What the AI is for, one line each. Speech was only under Advanced, so that
// Claude does none of it came out as a video with no transcript.
const JOBS = [
  {
    role: 'llm',
    title: 'Reading and answers',
    icon: 'article',
    tip: 'Gives each save its title, summary and tags, and writes the answer when you Ask.',
    lacks: 'Nothing you save is read or filed.',
  },
  {
    role: 'vision',
    title: 'Pictures',
    icon: 'image',
    tip: 'Describes photos and screenshots in words, so a search can find what is in them.',
    lacks: 'Pictures are saved, but not described.',
  },
  {
    role: 'embed',
    title: 'Search by meaning',
    icon: 'search',
    tip: 'Finds a save by what it is about, even when none of your words are in it.',
    lacks: 'Ask only matches words right now.',
  },
  {
    role: 'speech',
    title: 'Transcripts',
    icon: 'audio',
    tip: 'Writes out podcasts, audio files and videos that have no captions, to read and search. Videos with captions never need it.',
    lacks: 'Only videos with captions get one.',
  },
] as const

export function ConnectionPanel({
  cfg,
  onChanged,
}: {
  cfg: Settings
  /** Connecting and leaving both rewrite roles and models, so the view is handed
   *  the server's whole new answer rather than a patch to merge. */
  onChanged: (next: Settings) => void
}) {
  // Set by KOTHAI_AI_*_BASE_URL: every endpoint route answers 409 env_managed,
  // so Change and Disconnect were buttons that could only fail.
  const env = cfg.source === 'env'
  // Collapsed until asked for, because most people set this once and never
  // look at it again. The upgrade banner's link asks for it with #connect,
  // which is dropped once read so a later visit opens collapsed.
  const [open, setOpen] = useState<'shared' | 'embed' | 'speech' | 'leaving' | null>(() =>
    location.hash === '#connect' && cfg.source !== 'env' ? 'shared' : null,
  )
  useEffect(() => {
    if (location.hash === '#connect') history.replaceState(null, '', location.pathname)
  }, [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // What an Ollama lacks, said until anything here or under Advanced changes it.
  const [said, setSaid] = useState<{ done: Connected | null; of: Settings } | null>(null)
  const done = said?.of === cfg ? said.done : null

  const adopt = async (c: Connected | null) => {
    const next = await API.settings()
    onChanged(next)
    setSaid({ done: c, of: next })
    setOpen(null)
  }
  const disconnect = async () => {
    setBusy(true)
    setErr(null)
    try {
      await API.disconnectAi()
      await adopt(null)
    } catch (e) {
      setErr(apiError(e, 'Could not disconnect.'))
    }
    setBusy(false)
  }

  const { configured, host } = cfg.endpoint
  const service = cfg.catalogue.find(e => e.id === cfg.endpoint.providerId)
  // Claude: connected, with nothing doing search by meaning.
  const noSearch = service?.servesEmbeddings === false && !cfg.endpoints.embed.configured

  const form = (
    <div className="settings-row-extra conn-edit">
      {open === 'embed' && (
        <p className="conn-warn">
          Kothai will index everything you’ve saved, in the background. Ask keeps matching words until it’s done.
        </p>
      )}
      {/* Only when search would move: the whole library is indexed again in
          the background, and saying so on every change would be noise.
          Claude alone counts as inherited, so it was warned of losing a
          search by meaning it never had. */}
      {open === 'shared' && configured && !noSearch && cfg.endpoints.embed.inherited && (
        <p className="conn-warn">
          A different service indexes everything you have saved again, in the background. Ask finds things by their
          words until that is done.
        </p>
      )}
      <KeyField
        key={open}
        services={cfg.catalogue}
        job={open === 'embed' || open === 'speech' ? open : undefined}
        onConnected={adopt}
      />
    </div>
  )

  return (
    <>
      <SettingsRow
        className="settings-row settings-lead"
        icon={<Icon name={configured ? (cfg.endpoint.providerId ?? 'web') : 'spark'} size={36} />}
        tip={
          env
            ? undefined
            : 'The company, or your own machine, that does the thinking. Your key stays on this machine, and is never in a backup or an export.'
        }
        title={
          configured
            ? service?.label || host || 'A remote endpoint'
            : env
              ? 'No language model endpoint'
              : 'No service connected'
        }
        desc={
          <>
            {env ? (
              <p>
                {`Set by KOTHAI_AI_* environment variables.${cfg.endpoints.embed.inherited ? ' To use a separate embeddings endpoint, set KOTHAI_AI_EMBED_BASE_URL.' : ''}`}
              </p>
            ) : !configured ? (
              <p>
                AI is off. Connect a service, or an Ollama on your own hardware, to have what you save read and filed.
              </p>
            ) : (
              <p className="settings-ok" role="status">
                Connected
              </p>
            )}
            {done && done.missing.length > 0 && (
              <p>For the rest, run: {done.missing.map(m => `ollama pull ${m}`).join('; ')}</p>
            )}
          </>
        }
        action={
          !env &&
          open !== 'leaving' &&
          (open === 'shared' ? (
            <Button onClick={() => setOpen(null)}>Cancel</Button>
          ) : (
            <>
              {configured && (
                <Button tone="ghost" onClick={() => setOpen('leaving')}>
                  Disconnect
                </Button>
              )}
              <Button onClick={() => setOpen('shared')}>{configured ? 'Change' : 'Connect a service'}</Button>
            </>
          ))
        }
      >
        {open === 'leaving' && (
          <div className="settings-row-extra">
            <Confirm
              question="Disconnect? Nothing new is read, filed or searchable by meaning until you connect a service again."
              confirmLabel="Disconnect"
              busyLabel="Disconnecting…"
              busy={busy}
              onConfirm={disconnect}
              onCancel={() => setOpen(null)}
            />
          </div>
        )}
        {err && <RowStatus tone="error">{err}</RowStatus>}
        {open === 'shared' && form}
      </SettingsRow>

      {configured &&
        JOBS.map(({ role, title, icon, tip, lacks }) => {
          const model = cfg.envModels[role] ?? cfg.models[role]
          const { configured: served, providerId } = cfg.endpoints[role]
          // Only these two can have nowhere to go: a service without them.
          const addable = role === 'embed' || role === 'speech' ? role : null
          return (
            <SettingsRow
              key={role}
              className="settings-row conn-job"
              icon={<Icon name={icon} size={18} />}
              title={title}
              tip={tip}
              desc={
                served && model
                  ? undefined
                  : `${lacks} ${served ? 'Name a model for this under Advanced.' : `${service?.label ?? 'Your service'} can’t do this.`}`
              }
              action={
                served && model ? (
                  <span className="conn-model">
                    <Icon name={modelMark(model, providerId)} size={16} />
                    <code>{model}</code>
                  </span>
                ) : (
                  !env &&
                  !served &&
                  addable &&
                  (open === addable ? (
                    <Button onClick={() => setOpen(null)}>Cancel</Button>
                  ) : (
                    <Button aria-label={`Add a service for ${title.toLowerCase()}`} onClick={() => setOpen(addable)}>
                      Add a service
                    </Button>
                  ))
                )
              }
            >
              {addable && open === addable && form}
            </SettingsRow>
          )
        })}
    </>
  )
}
