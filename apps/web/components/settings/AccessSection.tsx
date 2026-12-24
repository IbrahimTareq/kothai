// PHONE & KEYS — keys, which let a Shortcut, a script or the phone reach Kothai
// without signing in.
// A save-only key opens POST /api/v1/items and nothing else (apps/server/router.ts),
// so this screen can promise that a leaked one costs junk links, not the library.
import { useState } from 'react'
import type { KeyScope } from '@kothai/api'
import { SettingsRow, RowStatus } from './SettingsRow'
import { ConnectPhone } from './ConnectPhone'
import { useKeys } from '../../data/useKeys'
import { writeClipboard } from '../../util/clipboard'
import { relTime } from '../../util/format'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'
import { Input } from '../../ui/Input'
import { Segmented } from '../../ui/Segmented'

const SCOPES: { value: KeyScope; label: string }[] = [
  { value: 'save', label: 'Save only' },
  { value: 'full', label: 'Full access' },
]
const SCOPE_MEANS: Record<KeyScope, string> = {
  save: 'Can add links, notes, images and PDFs. It cannot read, change or delete anything.',
  full: 'Can do everything you can here, deleting included.',
  mcp: 'Can search and read your library through an assistant. It cannot change anything.',
}
const scopeName = (scope: KeyScope) => SCOPES.find(s => s.value === scope)?.label ?? scope

export function AccessSection() {
  const { keys, shown, busy, error, create, remove, refresh } = useKeys()
  const [making, setMaking] = useState(false)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<KeyScope>('save')
  const [arming, setArming] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // Busy covers Enter too: pressed twice, it made two keys.
  const make = async () => {
    if (busy || !name.trim()) return
    setCopied(false)
    if (!(await create(name.trim(), scope))) return
    setName('')
    setMaking(false)
  }

  return (
    <div className="settings-rows">
      <ConnectPhone keys={keys} madeHere={shown?.id} refresh={refresh} />
      {keys?.map(k => (
        <SettingsRow
          key={k.id}
          title={k.name}
          desc={`${scopeName(k.scope)} · ${k.lastUsedAt ? `used ${relTime(Date.parse(k.lastUsedAt))}` : 'never used'}`}
          action={
            arming !== k.id && (
              // Red waits for the confirm: one per key made a list of alarms.
              <Button tone="ghost" onClick={() => setArming(k.id)} disabled={busy}>
                Remove
              </Button>
            )
          }
        >
          {arming === k.id && (
            <div className="settings-row-extra">
              <Confirm
                danger
                question="Anything using this key stops working."
                confirmLabel="Remove key"
                busy={busy}
                onConfirm={() => remove(k.id).then(() => setArming(null))}
                onCancel={() => setArming(null)}
              />
            </div>
          )}
          {shown?.id === k.id && (
            <div className="settings-row-extra keys-new">
              <Input
                readOnly
                className="settings-input mono"
                value={shown.token}
                aria-label={`Key ${k.name}`}
                onFocus={e => e.currentTarget.select()}
              />
              <Button onClick={async () => setCopied(await writeClipboard(shown.token))}>
                {copied ? 'Copied' : 'Copy'}
              </Button>
              <p className="settings-row-desc">
                Copy it now: it is shown only once. Send it as <code>Authorization: Bearer …</code>. To save, a{' '}
                <code>POST</code> to <code>/api/v1/items</code> with <code>{'{"url": "https://…"}'}</code> as JSON.
              </p>
            </div>
          )}
        </SettingsRow>
      ))}
      <SettingsRow
        title="Add a key"
        desc="One for each place, so you can remove one without the others."
        action={<Button onClick={() => setMaking(m => !m)}>{making ? 'Cancel' : 'New key…'}</Button>}
      >
        {making && (
          <div className="settings-row-extra keys-new">
            <Input
              autoFocus
              className="settings-input"
              value={name}
              placeholder="iPhone Shortcut"
              aria-label="Key name"
              onChange={e => setName(e.currentTarget.value)}
              onKeyDown={e => e.key === 'Enter' && make()}
            />
            <Segmented label="What the key can do" value={scope} onChange={setScope} options={SCOPES} />
            <Button tone="solid" onClick={make} disabled={busy || !name.trim()}>
              {busy ? 'Making…' : 'Make key'}
            </Button>
            <p className="settings-row-desc">{SCOPE_MEANS[scope]}</p>
          </div>
        )}
        {error && <RowStatus tone="error">{error}</RowStatus>}
      </SettingsRow>
    </div>
  )
}
