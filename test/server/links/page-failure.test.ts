// A page that cannot be read at all is a failure, with its reason, so the job
// list can tell "try again later" from "gone". fetchLinkMeta used to answer it
// with an empty result, and a site that was down for a minute was recorded as a
// page with nothing on it.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'

const answers = new Map<string, () => Response>()
const realSsrf = await import('../../../apps/server/lib/ssrf.ts')
mock.module('../../../apps/server/lib/ssrf.ts', {
  namedExports: {
    ...realSsrf,
    safeFetch: async (url: string) => {
      const host = new URL(url).hostname
      const answer = answers.get(host)
      if (!answer) throw new TypeError('fetch failed')
      return answer()
    },
  },
})
const { fetchLinkMeta } = await import('../../../apps/server/links/meta.ts')

test('a page that is gone, down or unreachable says which', async () => {
  for (const status of [404, 429, 503]) {
    answers.set('example.com', () => new Response(null, { status }))
    await assert.rejects(
      fetchLinkMeta('https://example.com/a', 'n'),
      (e: Error & { status?: number }) => e.status === status,
    )
  }
  answers.clear()
  await assert.rejects(fetchLinkMeta('https://example.com/a', 'n'), /fetch failed/)
})

test('a page that is down is no failure when its site still described it', async () => {
  answers.set('www.reddit.com', () => Response.json({ title: 'The post', author_name: 'someone' }))
  const meta = await fetchLinkMeta('https://www.reddit.com/r/a/comments/1/b/', 'n')
  assert.equal(meta.siteTitle, 'The post')
})

test('a page with nothing on it is not a failure', async () => {
  answers.set('example.com', () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }))
  assert.equal((await fetchLinkMeta('https://example.com/a', 'n')).siteTitle, null)
})
