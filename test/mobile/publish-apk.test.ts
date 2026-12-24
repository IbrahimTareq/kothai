import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publishApk } from '../../apps/mobile/scripts/publish-apk.ts'

type Asset = { id: number; name: string; content: string }
type Release = {
  id: number
  tag_name: string
  name: string
  prerelease: boolean
  make_latest?: string
  upload_url: string
  assets: Asset[]
}

const repo = 'someone/kothai'
const API = `https://api.github.com/repos/${repo}/releases`
const UPLOADS = `https://uploads.github.com/repos/${repo}/releases`

// GitHub's releases in memory, with the rule that matters here: two files of one
// release cannot share a name, neither by upload nor by rename.
function fakeGitHub(tags: string[]) {
  const releases: Release[] = []
  let id = 0
  const addRelease = (fields: { tag_name: string; name: string; prerelease: boolean }) => {
    const release = { ...fields, id: ++id, upload_url: `${UPLOADS}/${id}/assets{?name,label}`, assets: [] }
    releases.push(release)
    return release
  }
  for (const tag of tags) addRelease({ tag_name: tag, name: tag, prerelease: true })

  const github = {
    failUploadsTo: '',
    assets: (tag: string) =>
      Object.fromEntries(github.release(tag).assets.map(a => [a.name, a.content])) as Record<string, string>,
    release: (tag: string) => releases.find(r => r.tag_name === tag)!,
    fetch: (async (input: string, init: RequestInit = {}) => {
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer secret')
      const url = new URL(input)
      const base = url.origin + url.pathname
      const call = (method: string, pattern: string) =>
        (init.method ?? 'GET') === method ? new RegExp(`^${pattern}$`).exec(base) : null
      const reply = (status: number, body?: unknown) =>
        new Response(body === undefined ? null : JSON.stringify(body), { status })
      const owner = (assetId: string) => releases.find(r => r.assets.some(a => a.id === Number(assetId)))!

      let m = call('GET', `${API}/tags/(.+)`)
      if (m) {
        const found = github.release(m[1])
        return found ? reply(200, found) : reply(404, { message: 'Not Found' })
      }
      if (call('POST', API)) return reply(201, addRelease(JSON.parse(String(init.body))))
      m = call('PATCH', `${API}/(\\d+)`)
      if (m) {
        const release = releases.find(r => r.id === Number(m![1]))!
        return reply(200, Object.assign(release, JSON.parse(String(init.body))))
      }
      m = call('POST', `${UPLOADS}/(\\d+)/assets`)
      if (m) {
        const release = releases.find(r => r.id === Number(m![1]))!
        const name = url.searchParams.get('name')!
        if (release.tag_name === github.failUploadsTo) return reply(502, { message: 'Bad Gateway' })
        if (release.assets.some(a => a.name === name)) return reply(422, { message: 'already_exists' })
        const asset = { id: ++id, name, content: Buffer.from(init.body as Uint8Array).toString() }
        release.assets.push(asset)
        return reply(201, asset)
      }
      m = call('PATCH', `${API}/assets/(\\d+)`)
      if (m) {
        const release = owner(m[1])
        const { name } = JSON.parse(String(init.body))
        if (release.assets.some(a => a.name === name)) return reply(422, { message: 'already_exists' })
        return reply(200, Object.assign(release.assets.find(a => a.id === Number(m![1]))!, { name }))
      }
      m = call('DELETE', `${API}/assets/(\\d+)`)
      if (m) {
        const release = owner(m[1])
        release.assets = release.assets.filter(a => a.id !== Number(m![1]))
        return reply(204)
      }
      throw new Error(`GitHub has no ${init.method} ${input}`)
    }) as typeof fetch,
  }
  return github
}

const publish = (github: ReturnType<typeof fakeGitHub>, tag: string, content: string) =>
  publishApk({ apk: Buffer.from(content), tag, repo, token: 'secret', fetch: github.fetch })

test('the first release puts the APK on its own page and at the permanent address', async () => {
  const github = fakeGitHub(['app-v0.9.0'])
  await publish(github, 'app-v0.9.0', 'nine')

  assert.deepEqual(github.assets('app-v0.9.0'), { 'kothai-0.9.0.apk': 'nine' })
  assert.deepEqual(github.assets('android'), { 'kothai.apk': 'nine' })
  const { name, prerelease, make_latest } = github.release('android')
  assert.deepEqual(
    { name, prerelease, make_latest },
    { name: 'Kothai for Android 0.9.0', prerelease: true, make_latest: 'false' },
  )
})

test('a newer release takes over the permanent address and its name', async () => {
  const github = fakeGitHub(['app-v0.9.0', 'app-v0.10.0'])
  await publish(github, 'app-v0.9.0', 'nine')
  await publish(github, 'app-v0.10.0', 'ten')

  assert.deepEqual(github.assets('android'), { 'kothai.apk': 'ten' })
  assert.equal(github.release('android').name, 'Kothai for Android 0.10.0')
})

test('running one tag twice leaves one APK, the new one', async () => {
  const github = fakeGitHub(['app-v0.9.0'])
  await publish(github, 'app-v0.9.0', 'first')
  await publish(github, 'app-v0.9.0', 'second')

  assert.deepEqual(github.assets('app-v0.9.0'), { 'kothai-0.9.0.apk': 'second' })
  assert.deepEqual(github.assets('android'), { 'kothai.apk': 'second' })
})

test('an older release run late does not take the permanent address back', async () => {
  const github = fakeGitHub(['app-v0.9.0', 'app-v0.10.0'])
  await publish(github, 'app-v0.10.0', 'ten')
  await publish(github, 'app-v0.9.0', 'nine')

  assert.deepEqual(github.assets('app-v0.9.0'), { 'kothai-0.9.0.apk': 'nine' })
  assert.deepEqual(github.assets('android'), { 'kothai.apk': 'ten' })
  assert.equal(github.release('android').name, 'Kothai for Android 0.10.0')
})

test('a failed upload leaves the old APK where it was', async () => {
  const github = fakeGitHub(['app-v0.9.0', 'app-v0.10.0'])
  await publish(github, 'app-v0.9.0', 'nine')
  github.failUploadsTo = 'android'

  await assert.rejects(publish(github, 'app-v0.10.0', 'ten'), /502/)
  assert.deepEqual(github.assets('android'), { 'kothai.apk': 'nine' })
  assert.equal(github.release('android').name, 'Kothai for Android 0.9.0')
})

test('a run cut off after its upload does not block the next one', async () => {
  const github = fakeGitHub(['app-v0.9.0'])
  await publish(github, 'app-v0.9.0', 'nine')
  github.release('android').assets.push({ id: 999, name: 'new-kothai.apk', content: 'half' })
  await publish(github, 'app-v0.9.0', 'again')

  assert.deepEqual(github.assets('android'), { 'kothai.apk': 'again' })
})

test('a tag with no release is refused by name', async () => {
  await assert.rejects(publish(fakeGitHub([]), 'app-v0.9.0', 'nine'), /app-v0\.9\.0/)
})
