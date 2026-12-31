// The extension's own page: connecting to the address the pop-up was given, and
// disconnecting. It is also the extension's options page.
import { phoneAddress } from '../web/domain/phoneAddress.ts'
import { connect, connection, disconnect } from './connection.ts'
import { $, link, say, show } from './page.ts'

// Which browser, where and when, as Settings → Phone & keys will list the key.
function keyName(): string {
  const { brands, platform } = (
    navigator as unknown as { userAgentData: { brands: { brand: string }[]; platform: string } }
  ).userAgentData
  // Every one also lists Chromium and a made-up brand, "Not;A=Brand" or alike.
  const brand = brands.find(b => !/chromium|not.*brand/i.test(b.brand))?.brand ?? 'Chromium'
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return `${brand} on ${platform} · ${date}`
}

const button = $<HTMLButtonElement>('go')
function view(title: string, about: string, label = '', act: () => Promise<void> = async () => {}) {
  say('title', title)
  say('about', about)
  say('wrong', '')
  say('sign-in', '')
  button.textContent = label
  show('go', Boolean(label))
  button.onclick = async () => {
    button.disabled = true
    await act().catch((e: unknown) => say('wrong', String(e)))
    button.disabled = false
  }
}

function offer(origin: string) {
  const { host } = new URL(origin)
  view(
    `Connect this browser to ${host}?`,
    'It can save pages there. It can’t read your library.',
    'Connect',
    async () => {
      const { problem, signIn } = await connect(origin, keyName())
      if (!problem) return connected(origin, 'Go to any page and click the Kothai icon to save it.')
      say('wrong', problem)
      if (signIn) link('sign-in', 'Open Kothai to sign in', origin)
    },
  )
}

function connected(origin: string, about: string) {
  view(`Connected to ${new URL(origin).host}`, about, 'Disconnect', async () => {
    const was = await connection()
    await disconnect()
    // A key that can only save cannot remove itself.
    view('Disconnected', `To finish, remove “${was?.keyName}” in Kothai, under Settings → Phone & keys.`)
  })
}

const asked = phoneAddress(new URLSearchParams(location.search).get('origin') ?? '')
const now = await connection()
if (asked) offer(asked.origin)
else if (now) connected(now.origin, 'Click the Kothai icon on any page to save it.')
else view('Not connected', 'Click the Kothai icon to connect this browser.')
