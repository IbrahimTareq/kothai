// PHONE & KEYS — keys, which let a Shortcut, a script, an assistant or the phone
// reach Kothai without signing in.
// A save-only key opens POST /api/v1/items and nothing else (apps/server/router.ts),
// so this screen can promise that a leaked one costs junk links, not the library.
import { useState } from 'react'
import type { KeyScope } from '@kothai/api'
import { SettingsRow, RowStatus } from './SettingsRow'
import { ConnectPhone } from './ConnectPhone'
import { Icon } from '../icons'
import { useKeys } from '../../data/useKeys'
import { phoneAddress } from '../../domain/phoneAddress'
import { writeClipboard } from '../../util/clipboard'
import { relTime } from '../../util/format'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'
import { Input } from '../../ui/Input'
import { Segmented } from '../../ui/Segmented'

// An assistant's key is made under "Connect an assistant", so the picker
// offers the other two.
const SCOPE_NAMES: Record<KeyScope, string> = { save: 'Save only', full: 'Full access', mcp: 'Assistant' }
const SCOPES = (['save', 'full'] as const).map(value => ({ value, label: SCOPE_NAMES[value] }))
const SCOPE_MEANS: Record<KeyScope, string> = {
  save: 'Can add links, notes, images and PDFs. It cannot read, change or delete anything.',
  full: 'Can do everything you can here, deleting included.',
  mcp: 'Can search and read your library through an assistant. It cannot change anything.',
}

// CONNECT AN ASSISTANT — one `mcp` key, which may call /mcp and nothing else
// (apps/server/router.ts), shown once in the two forms Claude takes it: a
// command for Claude Code, and a secret address for Claude on the web and phone,
// which carry no header of their own.
type Props = {
  /** The key just made here, when it is an assistant's: its token exists only until Settings closes. */
  made: { token: string } | null
  busy: boolean
  create: (name: string) => Promise<boolean>
}

// `copy` names the button for a screen reader: a page of plain "Copy"s said
// nothing about which was which.
function Copyable({ label, copy, value }: { label: string; copy: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="settings-row-extra keys-new">
      <Input
        readOnly
        className="settings-input mono"
        value={value}
        aria-label={label}
        onFocus={e => e.currentTarget.select()}
      />
      <Button aria-label={copy} onClick={async () => setCopied(await writeClipboard(value))}>
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  )
}

function ConnectAssistant({ made, busy, create }: Props) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('Claude')

  // Busy covers Enter too, as for any key: pressed twice, it made two.
  const make = async () => {
    if (busy || !name.trim()) return
    if (await create(name.trim())) setOpen(false)
  }

  const origin = location.origin
  // Claude on the web and phone calls from Anthropic's cloud, so only an
  // address the open internet reaches over https will do. `phoneAddress` reads
  // localhost and a private range from the host's spelling.
  const reachable = phoneAddress(origin)?.reach === 'anywhere'

  return (
    <SettingsRow
      title="Connect an assistant"
      icon={<Icon name="ask" size={18} />}
      desc="Let Claude search and read your library. It cannot change anything."
      action={<Button onClick={() => setOpen(o => !o)}>{open ? 'Cancel' : 'Connect…'}</Button>}
    >
      {open && (
        <div className="settings-row-extra keys-new">
          <Input
            autoFocus
            className="settings-input"
            value={name}
            aria-label="Assistant's name"
            onChange={e => setName(e.currentTarget.value)}
            onKeyDown={e => e.key === 'Enter' && make()}
          />
          <Button tone="solid" onClick={make} disabled={busy || !name.trim()}>
            {busy ? 'Making…' : 'Make key'}
          </Button>
        </div>
      )}
      {made && (
        <>
          <div className="settings-row-extra">
            <p className="settings-row-desc">Copy these now: they are shown only once. For Claude Code, run:</p>
          </div>
          {/* Keyed by what they hold: a second key made here kept the first's
              "Copied" while the clipboard still had the first token. */}
          <Copyable
            key={`command ${made.token}`}
            label="Claude Code command"
            copy="Copy the Claude Code command"
            value={`claude mcp add --transport http kothai ${origin}/mcp --header "Authorization: Bearer ${made.token}"`}
          />
          <div className="settings-row-extra">
            <p className="settings-row-desc">
              For Claude on the web and phone, add a custom connector with this address. Anyone with this address can
              read your library until you remove it.
            </p>
          </div>
          <Copyable
            key={`address ${made.token}`}
            label="Secret address"
            copy="Copy the secret address"
            value={`${origin}/mcp/${made.token}`}
          />
          {!reachable && (
            <div className="settings-row-extra">
              <p className="conn-warn">
                Claude on the web and phone can't reach this address. It needs a public https address (see{' '}
                <a href="https://getkothai.com/docs/running-it/remote-access" target="_blank" rel="noreferrer">
                  Remote access
                </a>
                ).
              </p>
            </div>
          )}
        </>
      )}
    </SettingsRow>
  )
}

export function AccessSection({ networkAddress }: { networkAddress: string | null }) {
  const { keys, shown, busy, error, create, remove, refresh } = useKeys()
  const [making, setMaking] = useState(false)
  const [name, setName] = useState('')
  const [scope, setScope] = useState<KeyScope>('save')
  const [arming, setArming] = useState<string | null>(null)
  // Only "Connect an assistant" makes an mcp key, and it shows the token itself.
  const assistant = shown && keys?.find(k => k.id === shown.id)?.scope === 'mcp' ? shown : null

  // Busy covers Enter too: pressed twice, it made two keys.
  const make = async () => {
    if (busy || !name.trim()) return
    if (!(await create(name.trim(), scope))) return
    setName('')
    setMaking(false)
  }

  return (
    <div className="settings-rows">
      <ConnectPhone {...{ keys, refresh, networkAddress }} madeHere={shown?.id} />
      <ConnectAssistant made={assistant} busy={busy} create={name => create(name, 'mcp')} />
      {keys?.map(k => (
        <SettingsRow
          key={k.id}
          title={k.name}
          icon={<Icon name={k.scope === 'mcp' ? 'ask' : 'key'} size={18} />}
          desc={`${SCOPE_NAMES[k.scope]} · ${k.lastUsedAt ? `used ${relTime(Date.parse(k.lastUsedAt))}` : 'never used'}`}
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
          {shown?.id === k.id && !assistant && (
            <>
              <Copyable key={shown.token} label={`Key ${k.name}`} copy={`Copy the key ${k.name}`} value={shown.token} />
              <div className="settings-row-extra">
                <p className="settings-row-desc">
                  Copy it now: it is shown only once. Send it as <code>Authorization: Bearer …</code>. To save, a{' '}
                  <code>POST</code> to <code>/api/v1/items</code> with <code>{'{"url": "https://…"}'}</code> as JSON.
                </p>
              </div>
            </>
          )}
        </SettingsRow>
      ))}
      <SettingsRow
        title="Add a key"
        icon={<Icon name="plus" size={18} />}
        tip="A key lets a Shortcut, a script or another app reach Kothai without signing in."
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
