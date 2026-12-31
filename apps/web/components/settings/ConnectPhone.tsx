// CONNECT A PHONE — a QR code holding this Kothai's address and a one-time code,
// which the phone swaps for a key of its own (POST /api/v1/phone-codes/use). Open
// on the phone itself, a link into the app that carries the same two.
// The code is held in this component and drawn here: never in the page's own
// address, in storage, or sent to a service that draws QR codes.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Key, PhoneCode } from '@kothai/api'
import { encode } from 'uqr'
import { RowStatus, SettingsRow } from './SettingsRow'
import { Icon } from '../icons'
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

// A phone cannot scan its own screen, so it gets a link into the app instead. By
// width too: a tablet is touched as well, and can show the code to a phone.
const isPhone = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (max-width: 640px)').matches

type Props = {
  keys: Key[] | null
  /** The key "New key…" has just made on this screen: not a phone's. */
  madeHere?: string
  refresh: () => Promise<void>
  networkAddress: string | null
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
// `here`: first run offers this only with an address a phone can use, so none is asked for.
function PhonePanel({ keys, madeHere, refresh, networkAddress, here }: Props & { here?: boolean }) {
  const [phone] = useState(isPhone)
  const [typed, setTyped] = useState(() => phoneAddress(location.origin, networkAddress)?.origin ?? location.origin)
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
      // Kept on a phone: its code is renewed when the person comes back from the
      // app, and the key made there would then count as an old one.
      if (!phone) before.current = null
      setPhase({ at: 'live', ...made })
    }
    make().catch(() => {
      if (!closed) setPhase({ at: 'failed' })
    })
    return () => {
      closed = true
    }
  }, [attempt, refresh, phone])

  useEffect(() => {
    if (phase?.at !== 'live' || !keys) return
    before.current ??= new Set(keys.map(k => k.id))
    // Kept in the set, since the screen forgets it when the next key is made.
    if (madeHere) before.current.add(madeHere)
    const phone = keys.find(k => !before.current?.has(k.id))
    if (phone) setPhase({ at: 'connected', name: phone.name })
  }, [phase, keys, madeHere])

  const renew = useCallback(() => {
    setPhase(null)
    setAttempt(n => n + 1)
  }, [])

  useEffect(() => {
    if (phase?.at !== 'live') return
    const made = Date.now()
    const waiting = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      // Getting the app from a store outlasts a code, and the link has to work on
      // coming back. By the clock: a phone stops the timers of a page left behind.
      if (phone && Date.now() - made >= LIFE_MS) return renew()
      // One missed look is not worth an error: the next is two seconds away.
      refresh().catch(() => {})
    }, 2000)
    if (phone) return () => clearInterval(waiting)
    // From when the code arrived, never against a time the server sends: with its
    // clock five minutes behind this one, no QR was ever shown.
    const expiry = setTimeout(() => setPhase({ at: 'expired' }), LIFE_MS)
    return () => {
      clearInterval(waiting)
      clearTimeout(expiry)
    }
  }, [phase, refresh, phone, renew])

  const again = (label: string) => (
    <div className="settings-row-extra">
      <Button onClick={renew}>{label}</Button>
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
    if (phone)
      return (
        <div className="settings-row-extra">
          <Button asChild tone="solid" size="lg">
            <a
              href={`kothai://phone?server=${encodeURIComponent(address.origin)}&code=${encodeURIComponent(phase.code)}`}
            >
              Open in the Kothai app
            </a>
          </Button>
          <p className="settings-row-desc phone-get">Don't have the app? Get it, then come back here.</p>
          {/* Our own addresses, never a store's: an install keeps the links it
              shipped with, and the website can change where these lead. */}
          <div className="phone-stores">
            <Button asChild>
              <a href="https://getkothai.com/android" target="_blank" rel="noreferrer">
                <Icon name="android" size={16} />
                Get for Android
              </a>
            </Button>
            <Button asChild>
              <a href="https://getkothai.com/iphone" target="_blank" rel="noreferrer">
                <Icon name="apple" size={16} />
                Get for iPhone
              </a>
            </Button>
          </div>
        </div>
      )
    return (
      <div className="settings-row-extra">
        <QrCode text={`${address.origin}/connect#${phase.code}`} />
        <p className="settings-row-desc">{here && "Scan it with your phone's camera. "}Works once, for 5 minutes.</p>
        {NOTES[address.reach] && <p className="settings-row-desc">{NOTES[address.reach]}</p>}
      </div>
    )
  }

  return (
    <>
      {!here && !phone && (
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
      )}
      {answer()}
    </>
  )
}

// A row in Settings, opened by its button. At the end of first run it has the
// screen to itself, so `here` leaves only what is inside.
export function ConnectPhone({ here, ...rest }: Props & { here?: boolean }) {
  return here ? <PhonePanel here {...rest} /> : <PhoneRow {...rest} />
}

function PhoneRow(props: Props) {
  const [open, setOpen] = useState(false)
  const [phone] = useState(isPhone)
  const [show, hide] = phone ? ['Connect…', 'Cancel'] : ['Show code', 'Hide code']
  return (
    <SettingsRow
      title={phone ? 'Connect this phone' : 'Connect a phone'}
      desc={
        phone
          ? 'Open your library in the Kothai app, with nothing to type.'
          : "Scan a code with your phone's camera or the Kothai app."
      }
      action={<Button onClick={() => setOpen(o => !o)}>{open ? hide : show}</Button>}
    >
      {open && <PhonePanel {...props} />}
    </SettingsRow>
  )
}
