// ADVANCED — what most people never need: an address of their own, a separate
// service for search, pictures or speech, and the model names. Closed until opened.
import { useState } from 'react'
import type { Settings } from '@kothai/api'
import { SettingsFold, SettingsRow, RowStatus } from './SettingsRow'
import { KeyField } from './KeyField'
import { RemoteModelField, type Role } from './ModelPicker'
import { Icon } from '../icons'
import { API, apiError } from '../../data/api'
import { useConnectAi } from '../../data/useConnectAi'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'

const ROLE_META: Record<Role, { title: string; sub: string; tip: string }> = {
  llm: {
    title: 'Language',
    sub: 'Reads what you save and answers your questions.',
    tip: 'A bigger model writes better titles and answers, and costs more for each save.',
  },
  embed: {
    title: 'Embedding',
    sub: 'Lets Ask find by meaning.',
    tip: 'Only an embedding model works here. Switching indexes every save again, in the background.',
  },
  vision: {
    title: 'Vision',
    sub: 'Describes images so they become searchable.',
    tip: 'It has to be a model that can look at pictures. Many language models can, and can be named here too.',
  },
  speech: {
    title: 'Speech',
    sub: 'Turns podcasts into text you can read and search.',
    tip: 'Only a transcription model works here. It is charged by the minute of audio.',
  },
}

const JOBS = { embed: 'Search by meaning', vision: 'Pictures', speech: 'Transcripts' } as const
type Job = keyof typeof JOBS

function AddressForm({ job, onConnected }: { job?: Job; onConnected: () => Promise<void> }) {
  const [url, setUrl] = useState('')
  const { key, setKey, busy, error, connect } = useConnectAi(onConnected, job)
  return (
    <form
      className="settings-row-extra keys-new"
      onSubmit={e => {
        e.preventDefault()
        connect({ baseUrl: url })
      }}
    >
      <Input
        className="settings-input mono"
        aria-label="Address"
        placeholder={job === 'speech' ? 'https://api.groq.com/openai/v1' : 'http://192.168.1.20:8000/v1'}
        value={url}
        onChange={e => setUrl(e.target.value)}
      />
      <Input
        className="settings-input mono"
        type="password"
        autoComplete="off"
        aria-label="Key, if it needs one"
        placeholder="Key, if it needs one"
        value={key}
        onChange={e => setKey(e.target.value)}
      />
      <Button type="submit" tone="solid" disabled={busy || !url.trim()}>
        {busy ? 'Trying it…' : 'Connect'}
      </Button>
      {error && <RowStatus tone="error">{error}</RowStatus>}
    </form>
  )
}

export function AdvancedAi({
  cfg,
  onChanged,
  onWoke,
}: {
  cfg: Settings
  onChanged: (next: Settings) => void
  /** A role that was off now has a model, so there may be saved items to read. */
  onWoke: () => void
}) {
  const [open, setOpen] = useState<'address' | Job | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const env = cfg.source === 'env'
  const adopt = async () => {
    onChanged(await API.settings())
    setOpen(null)
  }
  const run = async (write: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setErr(null)
    try {
      await write()
    } catch (e) {
      setErr(apiError(e, 'That did not work. Try again.'))
    }
    // Whether or not it was taken: what the server holds is what is shown.
    await adopt().catch(() => {})
    setBusy(false)
  }
  const nameModel = (role: Role, name: string) =>
    cfg.models[role] !== name &&
    run(async () => {
      await API.saveSettings({ models: { [role]: name } })
      if (!cfg.models[role] && name) onWoke()
    })

  // Claude for everything else: "use the main service" for search would turn it off.
  // The same for speech, which most services lack.
  const main = cfg.catalogue.find(e => e.id === cfg.endpoint.providerId)
  const mainLacks = (job: Job) =>
    main !== undefined && ((job === 'embed' && !main.servesEmbeddings) || (job === 'speech' && !main.servesSpeech))
  const where = (job: Job) => {
    const { configured, host, inherited } = cfg.endpoints[job]
    if (!configured) return 'Off.'
    return inherited ? 'Done by the service above.' : `Done by ${host || 'a service of its own'}.`
  }

  return (
    <SettingsFold
      title="Advanced"
      icon={<Icon name="settings" size={18} />}
      tip="Most people never need this. What is chosen when you connect a service works as it is."
      desc="Your own address, a separate service for search, pictures or transcripts, and model names."
    >
      {err && <RowStatus tone="error">{err}</RowStatus>}
      {!env && (
        <>
          <SettingsRow
            title="Your own address"
            tip="For a model on your own hardware, or a service Kothai does not list. It takes the place of the service above."
            desc="Anything that speaks the OpenAI format: llama.cpp, vLLM, LM Studio, or an Ollama somewhere else."
            action={
              open !== 'address' ? (
                <Button onClick={() => setOpen('address')}>Set address</Button>
              ) : (
                <Button onClick={() => setOpen(null)}>Cancel</Button>
              )
            }
          >
            {open === 'address' && <AddressForm onConnected={adopt} />}
          </SettingsRow>
          {cfg.endpoint.configured &&
            (Object.keys(JOBS) as Job[]).map(job => (
              <SettingsRow
                key={job}
                title={JOBS[job]}
                tip="Has another service do just this, while the main one does the rest."
                desc={where(job)}
                action={
                  <>
                    {!cfg.endpoints[job].inherited && !mainLacks(job) && (
                      <Button tone="ghost" disabled={busy} onClick={() => run(() => API.disconnectAi({ role: job }))}>
                        Use the main service
                      </Button>
                    )}
                    {open !== job ? (
                      <Button aria-label={`Change service for ${JOBS[job].toLowerCase()}`} onClick={() => setOpen(job)}>
                        Change
                      </Button>
                    ) : (
                      <Button onClick={() => setOpen(null)}>Cancel</Button>
                    )}
                  </>
                }
              >
                {open === job && (
                  <div className="settings-row-extra">
                    <KeyField services={cfg.catalogue} job={job} onConnected={adopt} />
                    {/* Groq turns speech into text for a tenth of the price, and is no service
                        Kothai knows. */}
                    {job === 'speech' && <AddressForm job={job} onConnected={adopt} />}
                  </div>
                )}
              </SettingsRow>
            ))}
        </>
      )}
      {/* Not while nothing is connected: three fields with no list of models to
          offer, for a service that is not there. */}
      {(Object.keys(ROLE_META) as Role[])
        .filter(role => cfg.endpoints[role].configured)
        .map(role => (
          <SettingsRow
            key={role}
            title={`${ROLE_META[role].title} model`}
            tip={ROLE_META[role].tip}
            desc={ROLE_META[role].sub}
            action={
              <RemoteModelField
                role={role}
                providerId={cfg.endpoints[role].providerId}
                label={`${ROLE_META[role].title} model`}
                value={cfg.models[role]}
                options={cfg.presets[role]}
                busy={busy}
                envSet={cfg.envModels[role]}
                onCommit={v => nameModel(role, v)}
              />
            }
          />
        ))}
    </SettingsFold>
  )
}
