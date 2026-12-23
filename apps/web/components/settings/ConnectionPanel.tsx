// CONNECTION — which AI service Kothai uses, and changing or leaving it. An
// address of your own, a service for one job and the model names are in
// AdvancedAi.
import { useEffect, useState } from 'react'
import { SettingsGroup } from './SettingsRow'
import { KeyField } from './KeyField'
import { API, apiError } from '../../data/api'
import type { Connected, Settings } from '@kothai/api'
import { whatWorks } from '../../domain/connected'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'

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
  const [open, setOpen] = useState<'shared' | 'embed' | 'leaving' | null>(() =>
    location.hash === '#connect' && cfg.source !== 'env' ? 'shared' : null,
  )
  useEffect(() => {
    if (location.hash === '#connect') history.replaceState(null, '', location.pathname)
  }, [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // What works, said until anything here or under Advanced changes it.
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

  return (
    <SettingsGroup label="Connection">
      <div className="conn">
        <div className="conn-state">
          <span className={`conn-where${configured && !service ? ' mono' : ''}`}>
            {configured
              ? service?.label || host || 'a remote endpoint'
              : env
                ? 'No language model endpoint'
                : 'No service connected'}
          </span>
          <span className="conn-sub">
            {env
              ? `Set by KOTHAI_AI_* environment variables.${cfg.endpoints.embed.inherited ? ' To use a separate embeddings endpoint, set KOTHAI_AI_EMBED_BASE_URL.' : ''}`
              : configured
                ? 'Your key stays on this machine, and is never in a backup or an export.'
                : 'AI is off. Connect a service, or an Ollama on your own hardware, to have what you save read and filed.'}
          </span>
          {noSearch && !env && (
            <span className="conn-sub">
              Ask only matches words right now. {service.label} can’t search by meaning, so add a second service for
              that. {service.label} still does everything else.
            </span>
          )}
          {configured && !env && !cfg.endpoints.embed.inherited && (
            <span className="conn-sub">
              Search by meaning is done by {cfg.endpoints.embed.host || 'a service of its own'}.
            </span>
          )}
          {done && (
            <span className="conn-sub" role="status">
              {whatWorks(done)}
              {done.missing.length > 0 && ` For the rest, run: ${done.missing.map(m => `ollama pull ${m}`).join('; ')}`}
            </span>
          )}
        </div>
        {!env && !open && (
          <div className="conn-actions">
            {noSearch && <Button onClick={() => setOpen('embed')}>Add search by meaning</Button>}
            <Button onClick={() => setOpen('shared')}>{configured ? 'Change' : 'Connect a service'}</Button>
            {configured && <Button onClick={() => setOpen('leaving')}>Disconnect</Button>}
          </div>
        )}
      </div>

      {open === 'leaving' && (
        <div className="conn-edit">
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
      {err && (
        <div className="conn-err" role="alert">
          {err}
        </div>
      )}
      {(open === 'shared' || open === 'embed') && (
        <div className="conn-edit">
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
            job={open === 'embed' ? 'embed' : undefined}
            onConnected={adopt}
          />
          <div className="conn-actions">
            <Button onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </SettingsGroup>
  )
}
