// ADVANCED — what most people never need: an address of their own, a separate
// service for search or pictures, and the model names. Closed until opened.
import { useState } from 'react'
import type { Settings } from '@kothai/api'
import { SettingsGroup, SettingsRow, RowStatus } from './SettingsRow'
import { KeyField } from './KeyField'
import { RemoteModelField, ROLE_META, type Role } from './ModelPicker'
import { API, apiError } from '../../data/api'
import { useConnectAi } from '../../data/useConnectAi'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'

const JOBS = { embed: 'Search by meaning', vision: 'Pictures' } as const
type Job = keyof typeof JOBS

function AddressForm({ onConnected }: { onConnected: () => Promise<void> }) {
  const [url, setUrl] = useState('')
  const { key, setKey, busy, error, connect } = useConnectAi(onConnected)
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
        placeholder="http://192.168.1.20:8000/v1"
        value={url}
        onChange={e => setUrl(e.target.value)}
      />
      <Input
        className="settings-input mono"
        type="password"
        autoComplete="off"
        aria-label="Key, if it needs one"
        placeholder="key, if it needs one"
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
  const [shown, setShown] = useState(false)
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
  const chatOnly = cfg.catalogue.find(e => e.id === cfg.endpoint.providerId)?.servesEmbeddings === false
  const where = (job: Job) => {
    const { configured, host, inherited } = cfg.endpoints[job]
    if (!configured) return 'Off.'
    return inherited ? 'Done by the service above.' : `Done by ${host || 'a service of its own'}.`
  }

  return (
    <SettingsGroup label="Advanced">
      <div className="settings-rows">
        <SettingsRow
          title="Models and addresses"
          desc="Your own address, a separate service for search or pictures, and the model names."
          action={
            <Button aria-expanded={shown} onClick={() => setShown(s => !s)}>
              {shown ? 'Hide' : 'Show'}
            </Button>
          }
        >
          {err && <RowStatus tone="error">{err}</RowStatus>}
        </SettingsRow>
        {shown && !env && (
          <>
            <SettingsRow
              title="Your own address"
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
                  desc={where(job)}
                  action={
                    <div className="conn-actions">
                      {!cfg.endpoints[job].inherited && !(job === 'embed' && chatOnly) && (
                        <Button disabled={busy} onClick={() => run(() => API.disconnectAi({ role: job }))}>
                          Use the main service
                        </Button>
                      )}
                      {open !== job ? (
                        <Button onClick={() => setOpen(job)}>Use another service</Button>
                      ) : (
                        <Button onClick={() => setOpen(null)}>Cancel</Button>
                      )}
                    </div>
                  }
                >
                  {open === job && (
                    <div className="settings-row-extra">
                      <KeyField services={cfg.catalogue} job={job} onConnected={adopt} />
                    </div>
                  )}
                </SettingsRow>
              ))}
          </>
        )}
        {/* Not while nothing is connected: three fields with no list of models to
            offer, for a service that is not there. */}
        {shown &&
          (Object.keys(ROLE_META) as Role[])
            .filter(role => cfg.endpoints[role].configured)
            .map(role => (
              <SettingsRow key={role} title={`${ROLE_META[role].title} model`} desc={ROLE_META[role].sub}>
                <RemoteModelField
                  role={role}
                  value={cfg.models[role]}
                  options={cfg.presets[role]}
                  busy={busy}
                  envSet={cfg.envModels[role]}
                  onCommit={v => nameModel(role, v)}
                />
              </SettingsRow>
            ))}
      </div>
    </SettingsGroup>
  )
}
