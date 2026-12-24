// CONNECT A PHONE — a QR code holding this Kothai's address and a one-time code,
// which the phone swaps for a key of its own (POST /api/v1/phone-codes/use).
// The code is held in this component and drawn here: never in the page's own
// address, in storage, or sent to a service that draws QR codes.
import { useEffect, useRef, useState } from 'react'
import type { Key, PhoneCode } from '@kothai/api'
import { encode } from 'uqr'
import { RowStatus, SettingsRow } from './SettingsRow'
import { API } from '../../data/api'
import { phoneAddress, type Reach } from '../../domain/phoneAddress'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'

const NOTES: Partial<Record<Reach, string>> = {
  wifi: 'Works on this Wi-Fi only.',
  tailscale: 'Needs Tailscale on the phone.',
  'needs-https': 'iPhones need an https address. Android works with this one.',
}

// How long the server keeps a code (LIFE_MS, accounts/phone-codes.ts).
const LIFE_MS = 5 * 60_000

type Keys = {
  keys: Key[] | null
  /** The key "New key…" has just made on this screen: not a phone's. */
  madeHere?: string
  refresh: () => Promise<void>
}
type Phase = ({ at: 'live' } & PhoneCode) | { at: 'connected'; name: string } | { at: 'expired' } | { at: 'failed' }

function QrCode({ text }: { text: string }) {
  // Four empty modules round it, without which a camera may not find the code.
  const { data, size } = encode(text, { border: 4 })
  const dark = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')
  return (
    <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code to connect a phone">
      <path d={dark} />
    </svg>
  )
}

// Mounted only while open, so closing it drops the code and stops the timers.
function PhonePanel({ keys, madeHere, refresh }: Keys) {
  const [typed, setTyped] = useState(() => location.origin)
  // Counts the codes asked for; none until the address is one a phone can use.
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<Phase | null>(null)
  // The keys there when the code was made, and any made here since: another is the phone's.
  const before = useRef<Set<string> | null>(null)
  const address = phoneAddress(typed)
  const usable = address !== null && address.reach !== 'this-computer'

  // Not one code per edit: a new code ends the one before it.
  useEffect(() => {
    if (usable) setAttempt(n => n || 1)
  }, [usable])

  useEffect(() => {
    if (!attempt) return
    let closed = false
    const make = async () => {
      // The list first: a key made in another tab since Settings opened was
      // otherwise announced as the phone.
      await refresh()
      // Closed while the list loaded: a code made now would end the one before
      // it, which by then may be the one a reopened panel is showing.
      if (closed) return
      const made = await API.newPhoneCode()
      // Nothing is set for a panel that has gone.
      if (closed) return
      before.current = null
      setPhase({ at: 'live', ...made })
    }
    make().catch(() => {
      if (!closed) setPhase({ at: 'failed' })
    })
    return () => {
      closed = true
    }
  }, [attempt, refresh])

  useEffect(() => {
    if (phase?.at !== 'live' || !keys) return
    before.current ??= new Set(keys.map(k => k.id))
    // Kept in the set, since the screen forgets it when the next key is made.
    if (madeHere) before.current.add(madeHere)
    const phone = keys.find(k => !before.current?.has(k.id))
    if (phone) setPhase({ at: 'connected', name: phone.name })
  }, [phase, keys, madeHere])

  useEffect(() => {
    if (phase?.at !== 'live') return
    const waiting = setInterval(() => {
      // One missed look is not worth an error: the next is two seconds away.
      if (document.visibilityState === 'visible') refresh().catch(() => {})
    }, 2000)
    // From when the code arrived, never against a time the server sends: with its
    // clock five minutes behind this one, no QR was ever shown.
    const expiry = setTimeout(() => setPhase({ at: 'expired' }), LIFE_MS)
    return () => {
      clearInterval(waiting)
      clearTimeout(expiry)
    }
  }, [phase, refresh])

  const again = (label: string) => (
    <div className="settings-row-extra">
      <Button
        onClick={() => {
          setPhase(null)
          setAttempt(n => n + 1)
        }}
      >
        {label}
      </Button>
    </div>
  )

  const answer = () => {
    if (phase?.at === 'connected') return <RowStatus>{phase.name} connected</RowStatus>
    if (!address) return <RowStatus tone="error">That isn't a web address.</RowStatus>
    if (address.reach === 'this-computer')
      return (
        <RowStatus>
          Your phone can't open this address. Enter the one it can use.{' '}
          <a href="https://getkothai.com/docs/running-it/remote-access" target="_blank" rel="noreferrer">
            How to reach Kothai from your phone
          </a>
        </RowStatus>
      )
    if (phase?.at === 'expired')
      return (
        <>
          <RowStatus>This code has expired.</RowStatus>
          {again('New code')}
        </>
      )
    if (phase?.at === 'failed')
      return (
        <>
          {/* Not apiError: with the server down it showed only "Failed to fetch". */}
          <RowStatus tone="error">Could not make a code. Check the server and try again.</RowStatus>
          {again('Try again')}
        </>
      )
    if (!phase) return null
    return (
      <div className="settings-row-extra">
        <QrCode text={`${address.origin}/connect#${phase.code}`} />
        <p className="settings-row-desc">Works once, for 5 minutes.</p>
        {NOTES[address.reach] && <p className="settings-row-desc">{NOTES[address.reach]}</p>}
      </div>
    )
  }

  return (
    <>
      <div className="settings-row-extra">
        <Input
          className="settings-input mono"
          aria-label="Address your phone will use"
          inputMode="url"
          autoCapitalize="off"
          spellCheck={false}
          value={typed}
          onChange={e => setTyped(e.currentTarget.value)}
        />
      </div>
      {answer()}
    </>
  )
}

export function ConnectPhone(props: Keys) {
  const [open, setOpen] = useState(false)
  return (
    <SettingsRow
      title="Connect a phone"
      desc="Scan a code with your phone's camera or the Kothai app."
      action={<Button onClick={() => setOpen(o => !o)}>{open ? 'Hide code' : 'Show code'}</Button>}
    >
      {open && <PhonePanel {...props} />}
    </SettingsRow>
  )
}
