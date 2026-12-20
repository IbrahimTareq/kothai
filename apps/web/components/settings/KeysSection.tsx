// KEYS — let a Shortcut, a script or the phone reach Kothai without signing in.
// A save-only key opens POST /api/v1/items and nothing else (apps/server/router.ts),
// so this screen can promise that a leaked one costs junk links, not the library.
import { useState } from 'react'
import type { KeyScope } from '@kothai/api'
import { SettingsGroup, SettingsRow, RowStatus } from './SettingsRow'
import { useKeys } from '../../data/useKeys'
import { writeClipboard } from '../../util/clipboard'
import { relTime } from '../../util/format'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'
import { Input } from '../../ui/Input'
import { Segmented } from '../../ui/Segmented'

const SCOPES: { value: KeyScope; label: string }[] = [
  { value: 'save', label: 'Save links only' },
  { value: 'full', label: 'Full access' },
]
const scopeName = (scope: KeyScope) => SCOPES.find(s => s.value === scope)?.label ?? scope

export function KeysSection() {
  const { keys, shown, busy, error, create, remove } = useKeys()
  const [name, setName] = useState('')
  const [scope, setScope] = useState<KeyScope>('save')
  const [arming, setArming] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const make = async () => {
    setCopied(false)
    await create(name.trim(), scope)
    setName('')
  }

  return (
    <SettingsGroup
      label="Keys"
      sub="For an iOS Shortcut, a script or the phone. A save-only key can save links and nothing else: it cannot read, change or delete anything in your library."
    >
      <div className="settings-rows">
        {keys?.map(k => (
          <SettingsRow
            key={k.id}
            title={k.name}
            desc={`${scopeName(k.scope)} · ${k.lastUsedAt ? `used ${relTime(Date.parse(k.lastUsedAt))}` : 'never used'}`}
            action={
              arming !== k.id && (
                <Button danger onClick={() => setArming(k.id)} disabled={busy}>
                  Remove
                </Button>
              )
            }
          >
            {arming === k.id && (
              <Confirm
                inline
                danger
                question="Anything using this key stops working."
                confirmLabel="Remove key"
                busy={busy}
                onConfirm={() => remove(k.id).then(() => setArming(null))}
                onCancel={() => setArming(null)}
              />
            )}
            {shown?.id === k.id && (
              <div className="settings-row-extra keys-new">
                <Input
                  readOnly
                  className="wizard-input mono"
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
          title="New key"
          desc="Name it after where it will live, so you know which to remove."
          action={
            <Button tone="solid" onClick={make} disabled={busy || !name.trim()}>
              {busy ? 'Making…' : 'Make key'}
            </Button>
          }
        >
          <div className="settings-row-extra keys-new">
            <Input
              className="wizard-input"
              value={name}
              placeholder="iPhone Shortcut"
              aria-label="Key name"
              onChange={e => setName(e.currentTarget.value)}
              onKeyDown={e => e.key === 'Enter' && name.trim() && make()}
            />
            <Segmented label="What the key can do" value={scope} onChange={setScope} options={SCOPES} />
          </div>
          {error && <RowStatus tone="error">{error}</RowStatus>}
        </SettingsRow>
      </div>
    </SettingsGroup>
  )
}
