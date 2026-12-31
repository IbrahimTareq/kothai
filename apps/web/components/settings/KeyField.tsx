// Paste an AI key, or use an Ollama that is running. First run and Settings
// share it: they were two copies of one form once, and drifted.
import { useEffect, useId, useState } from 'react'
import type { Connected, EndpointOption } from '@kothai/api'
import { serviceOfKey } from '@kothai/api/keys'
import { API } from '../../data/api'
import { useConnectAi } from '../../data/useConnectAi'
import { Icon } from '../icons'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import { Popover } from '../../ui/Popover'

export function KeyField({
  services,
  job,
  onConnected,
}: {
  services: EndpointOption[]
  /** Only this job goes to the service. Left out, everything does. */
  job?: 'embed' | 'vision' | 'speech'
  onConnected: (c: Connected) => void | Promise<void>
}) {
  const { key, setKey, busy, error, asking, connect } = useConnectAi(onConnected, job)
  const [ollama, setOllama] = useState(false)
  const id = useId()
  const does = (s: EndpointOption) => (job === 'embed' ? s.servesEmbeddings : job === 'speech' ? s.servesSpeech : true)
  const withKeys = services.filter(s => s.needsKey && does(s))
  const from = serviceOfKey(key, withKeys)

  useEffect(() => {
    let gone = false
    API.findOllama()
      .then(r => !gone && setOllama(r.found))
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [])

  return (
    <form
      className="key-field"
      onSubmit={e => {
        e.preventDefault()
        if (key.trim()) connect()
      }}
    >
      <div className="key-head">
        <label className="eyebrow" htmlFor={id}>
          AI key
        </label>
        <Popover
          label="Where to get a key"
          trigger={
            <Button type="button" size="xs" tone="ghost">
              Where do I get one?
            </Button>
          }
        >
          <ul className="key-sources">
            {withKeys.map(s => (
              <li key={s.id}>
                <a href={s.keyUrl} target="_blank" rel="noreferrer">
                  <Icon name={s.id} size={14} /> {s.label} <Icon name="external" size={12} />
                </a>
                <span>{s.note}</span>
              </li>
            ))}
          </ul>
        </Popover>
      </div>
      <div className="key-row">
        <Input
          id={id}
          className="settings-input mono"
          type="password"
          autoComplete="off"
          value={key}
          placeholder="Paste it here"
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={e => setKey(e.target.value)}
        />
        <Button type="submit" tone="solid" disabled={busy || !key.trim()}>
          {busy ? 'Trying it…' : 'Connect'}
        </Button>
      </div>
      {asking ? (
        <div className="key-asking" role="alert">
          <p>Kothai doesn’t recognise this key, so it hasn’t sent it anywhere. Which service is it from?</p>
          <div className="key-services">
            {withKeys.map(s => (
              <Button key={s.id} type="button" disabled={busy} onClick={() => connect({ providerId: s.id })}>
                <Icon name={s.id} size={14} />
                {s.label}
              </Button>
            ))}
          </div>
          <p>For any other service, add its address in Settings → AI, under Advanced.</p>
        </div>
      ) : (
        <>
          <ul className="key-marks" aria-label="Works with a key from">
            {withKeys.map(s => (
              <li key={s.id} data-from={from ? s === from : undefined}>
                <Icon name={s.id} size={16} />
                {s.label}
              </li>
            ))}
          </ul>
          <p className="key-hint">
            <span role="status">{from && `This key is from ${from.label}. `}</span>
            Kept on this machine only. It is never in a backup or an export, and goes only to the service it is from.
          </p>
        </>
      )}
      {error && (
        <p className="conn-err" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      {ollama && job !== 'speech' && (
        <div className="key-ollama">
          {/* With a job, everything else still goes to the main service. */}
          <Icon name="ollama-local" size={24} />
          <span>Ollama is running on this machine.{!job && ' With it, nothing you save goes to an AI company.'}</span>
          <Button type="button" disabled={busy} onClick={() => connect({ providerId: 'ollama-local' })}>
            Use Ollama
          </Button>
        </div>
      )}
    </form>
  )
}
