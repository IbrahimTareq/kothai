// The client and the router are two lists of the same addresses. Every method is
// called here and looked up in the server's own table, so a route renamed on one
// side only fails a test instead of a screen.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClient } from '@kothai/api'
import { match } from '../../apps/server/routes/match.ts'
import { open, routes } from '../../apps/server/router.ts'

const sent: { method: string; path: string; type: string | null }[] = []
const fetch = (async (url: string, init?: RequestInit) => {
  sent.push({
    method: init?.method ?? 'GET',
    path: new URL(url).pathname,
    type: new Headers(init?.headers).get('content-type'),
  })
  return new Response('{}')
}) as typeof globalThis.fetch
const api = createClient({ baseUrl: 'http://h', fetch })

const calls: Record<Exclude<keyof typeof api, 'links'>, () => Promise<unknown>> = {
  info: () => api.info(),
  items: () => api.items(),
  similar: () => api.similar({ q: 'x' }),
  item: () => api.item('a/b'),
  saveItem: () => api.saveItem({ url: 'https://x.test' }),
  saveFile: () => api.saveFile(new Blob(['x']), 'x.png'),
  updateItem: () => api.updateItem('a', {}),
  deleteItem: () => api.deleteItem('a'),
  relabelItem: () => api.relabelItem('a'),
  rereadItem: () => api.rereadItem('a'),
  transcribe: () => api.transcribe('i'),
  look: () => api.look('a'),
  loadSlides: () => api.loadSlides('a'),
  addHighlight: () => api.addHighlight('a', { start: 0, end: 1 }),
  removeHighlight: () => api.removeHighlight('a', 'h'),
  removeFound: () => api.removeFound('a', 1),
  restoreFound: () => api.restoreFound('a', 1),
  changes: () => api.changes(),
  trash: () => api.trash(),
  restoreFromTrash: () => api.restoreFromTrash('a'),
  emptyTrash: () => api.emptyTrash('2026-01-01T00:00:00.000Z'),
  nextPile: () => api.nextPile(),
  declutter: () => api.declutter({ keep: [], letGo: [] }),
  undoDeclutter: () => api.undoDeclutter({ keep: [], letGo: [] }),
  bringBack: () => api.bringBack(),
  hideBringBack: () => api.hideBringBack('2026-12-21'),
  markOpened: () => api.markOpened('a'),
  spaces: () => api.spaces(),
  createSpace: () => api.createSpace({ name: 'S' }),
  updateSpace: () => api.updateSpace('s', {}),
  deleteSpace: () => api.deleteSpace('s'),
  addToSpace: () => api.addToSpace('s', 'a'),
  removeFromSpace: () => api.removeFromSpace('s', 'a'),
  sortSpaces: () => api.sortSpaces(),
  spaceSort: () => api.spaceSort(),
  undoSpaceSort: () => api.undoSpaceSort(),
  changePassword: () => api.changePassword({ current: 'a', password: 'b' }),
  members: () => api.members(),
  removeMember: () => api.removeMember('m'),
  invite: () => api.invite(),
  cancelInvite: () => api.cancelInvite('i'),
  ask: () => api.ask({ question: 'q' }, {}),
  undoFiled: () => api.undoFiled('f'),
  chats: () => api.chats(),
  chat: () => api.chat('c'),
  renameChat: () => api.renameChat('c', 't'),
  deleteChat: () => api.deleteChat('c'),
  status: () => api.status(),
  settings: () => api.settings(),
  saveSettings: () => api.saveSettings({ models: {} }),
  connectAi: () => api.connectAi({ key: 'k' }),
  disconnectAi: () => api.disconnectAi(),
  findOllama: () => api.findOllama(),
  signIn: () => api.signIn({ email: 'a@b.c', password: 'p' }),
  signInForKey: () => api.signInForKey({ email: 'a@b.c', password: 'p', keyName: 'n', scope: 'full' }),
  signOut: () => api.signOut(),
  keys: () => api.keys(),
  createKey: () => api.createKey({ name: 'k', scope: 'save' }),
  removeKey: () => api.removeKey('k'),
  newPhoneCode: () => api.newPhoneCode(),
  usePhoneCode: () => api.usePhoneCode({ code: 'c', keyName: 'n' }),
  usage: () => api.usage(),
  jobs: () => api.jobs(),
  retryJobs: () => api.retryJobs(),
  prioritizeJobs: () => api.prioritizeJobs([]),
  relabelAll: () => api.relabelAll(),
  readSaved: () => api.readSaved(),
  importFiles: () => api.importFiles({ files: [] }),
  backups: () => api.backups(),
  setBackups: () => api.setBackups({ enabled: true }),
  restore: () => api.restore(new Blob(['x'])),
  wipe: () => api.wipe('DELETE'),
}

test('every method of the client reaches a route of its own', async () => {
  assert.deepEqual(Object.keys(api).sort(), [...Object.keys(calls), 'links'].sort())
  for (const run of Object.values(calls)) await run()
  // info answers before the gate, so it is not in the table.
  const lost = sent.filter(s => s.path !== '/api/v1/info' && !found(s.method, s.path))
  assert.deepEqual(lost, [])
  // And the other way round. Pictures are read by their own address, and the
  // connector by assistants, not by the app.
  const used = new Set(sent.map(s => match(routes, s.method, s.path)).map(m => m && m !== 'method' && m.run))
  for (const link of linked()) used.add(link)
  const unused = routes.filter(([, , run]) => !used.has(run)).map(([method, path]) => `${method} ${path}`)
  assert.deepEqual(unused, ['GET /api/v1/files/:id', 'POST /mcp', 'POST /mcp/:token'])
})

const found = (method: string, path: string) =>
  [match(routes, method, path), match(open, method, path)].some(m => m !== null && m !== 'method')

const linked = () =>
  [api.links.export, api.links.backupNow, api.links.backup('a b.tar.gz')].map(link => {
    const m = match(routes, 'GET', new URL(link).pathname)
    assert.ok(m && m !== 'method', link)
    return m.run
  })

test('the address the app sends a backup to is the one restore() uses', () => {
  const m = match(routes, 'POST', new URL(api.links.restore).pathname)
  assert.ok(m && m !== 'method')
  assert.equal(m.run, routes.find(([, path]) => path === '/api/v1/restore')?.[2])
})

// The server refuses a change without it: see the content types in router.ts.
test('every change names a content type a browser must ask about first', () => {
  const bare = sent.filter(
    s => s.method !== 'GET' && !['application/json', 'application/octet-stream'].includes(s.type ?? ''),
  )
  assert.deepEqual(bare, [])
})
