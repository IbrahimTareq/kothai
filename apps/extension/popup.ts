// The pop-up: saves the page in front as it opens, or asks where Kothai is.
import { phoneAddress } from '../web/domain/phoneAddress.ts'
import { chrome } from './browser.ts'
import { connection } from './connection.ts'
import { $, link, say, show } from './page.ts'
import { canSave, told, visit, type Outcome } from './save.ts'

function askWhere(known = '') {
  $<HTMLInputElement>('address').value = known
  show('where')
  $('address').focus()
}
$('where').onsubmit = e => {
  e.preventDefault()
  const typed = $<HTMLInputElement>('address').value.trim()
  // Chrome reads "my kothai" as a host named my%20kothai; Node, and so the tests, do not.
  const at = /\s/.test(typed) ? null : phoneAddress(typed)
  if (!at) return say('wrong', 'That isn’t an address. Copy it from your Kothai tab.')
  // A page of its own: the browser's question about access can close a pop-up.
  chrome.tabs.create({ url: `connect.html?${new URLSearchParams({ origin: at.origin })}` })
}

const to = await connection()
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
if (!to) askWhere()
else if (!canSave(tab?.url)) say('said', 'Kothai can only save web pages.')
else {
  const { origin } = to
  const { host } = new URL(origin)
  const here = visit(tab.url, req => chrome.runtime.sendMessage(req) as Promise<Outcome>)
  const after = (got: Outcome, what: 'page' | 'note') => {
    say('said', told(got, host, what))
    show('again', !got.ok && got.why !== 'disconnected' && what === 'page')
    if (!got.ok && got.why === 'disconnected') askWhere(origin)
  }
  const savePage = async () => {
    show('again', false)
    say('said', 'Saving…')
    const got = await here.page()
    after(got, 'page')
    if (!got.ok) return
    link('open', 'Open in Kothai', `${origin}/item/${encodeURIComponent(got.id)}`)
    show('more')
    $('note').focus()
  }
  $('again').onclick = savePage
  $('more').onsubmit = async e => {
    e.preventDefault()
    const note = $<HTMLInputElement>('note').value.trim()
    if (!note) return
    say('said', 'Adding your note…')
    const got = await here.note(note)
    after(got, 'note')
    // Kept when it failed, so that Enter tries it again.
    show('more', !got.ok)
  }
  await savePage()
}
