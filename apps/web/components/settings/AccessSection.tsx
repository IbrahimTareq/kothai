// ACCESS — keys, which let a Shortcut, a script or the phone reach Kothai
// without signing in, and signing this browser out.
// A save-only key opens POST /api/v1/items and nothing else (apps/server/router.ts),
// so this screen can promise that a leaked one costs junk links, not the library.
import { useState } from 'react'
import type { KeyScope } from '@kothai/api'
import { SettingsGroup, SettingsRow, RowStatus } from './SettingsRow'
import { API, apiError } from '../../data/api'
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
const scopeName = (scope: KeyScope) => SCOPES.find(s => s.value === scope)?.label ?? scope

function KeysSection() {
  const { keys, shown, busy, error, create, remove } = useKeys()
  const [name, setName] = useState('')
  const [scope, setScope] = useState<KeyScope>('save')
  const [arming, setArming] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // Busy covers Enter too: pressed twice, it made two keys.
  const make = async () => {
    if (busy || !name.trim()) return
    setCopied(false)
    if (await create(name.trim(), scope)) setName('')
  }

  return (
    <SettingsGroup
      label="Keys"
      sub="For an iOS Shortcut, a script or the phone. A save-only key can save links, notes, images and PDFs and nothing else: it cannot read, change or delete anything in your library."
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
              className="settings-input"
              value={name}
              placeholder="iPhone Shortcut"
              aria-label="Key name"
              onChange={e => setName(e.currentTarget.value)}
              onKeyDown={e => e.key === 'Enter' && make()}
            />
            <Segmented label="What the key can do" value={scope} onChange={setScope} options={SCOPES} />
          </div>
          {error && <RowStatus tone="error">{error}</RowStatus>}
        </SettingsRow>
      </div>
    </SettingsGroup>
  )
}

export function AccessSection() {
  const [signOutError, setSignOutError] = useState<string | null>(null)
  return (
    <>
      <KeysSection />
      <SettingsGroup label="This browser">
        <div className="settings-rows">
          <SettingsRow
            title="Sign out"
            desc="Kothai asks for your email and password here again. Keys keep working."
            action={
              // Reloading lands on the server's own sign-in page. Only once
              // signed out: reloading after a failure looked like it worked.
              <Button
                onClick={() =>
                  API.signOut().then(
                    () => window.location.reload(),
                    e => setSignOutError(apiError(e, 'Could not sign out. Check the server and try again.')),
                  )
                }
              >
                Sign out
              </Button>
            }
          >
            {signOutError && <RowStatus tone="error">{signOutError}</RowStatus>}
          </SettingsRow>
        </div>
      </SettingsGroup>
    </>
  )
}
