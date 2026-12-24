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
    // Runs before GitHub answers; what it returns is the answer instead.
    intercept: undefined as undefined | ((method: string, url: string) => Promise<Response | undefined>),
    assets: (tag: string) =>
      Object.fromEntries(github.release(tag).assets.map(a => [a.name, a.content])) as Record<string, string>,
    release: (tag: string) => releases.find(r => r.tag_name === tag)!,
    fetch: (async (input: string, init: RequestInit = {}) => {
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer secret')
      const instead = await github.intercept?.(init.method ?? 'GET', input)
      if (instead) return instead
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

test('a newer release that lands during a slow upload keeps the permanent address', async () => {
  const github = fakeGitHub(['app-v0.9.0', 'app-v0.10.0'])
  await publish(github, 'app-v0.9.0', '0.9.0')
  const uploadToAndroid = github.release('android').upload_url.split('{')[0]
  github.intercept = async (method, url) => {
    if (method === 'POST' && url.startsWith(uploadToAndroid)) {
      github.intercept = undefined
      await publish(github, 'app-v0.10.0', '0.10.0')
    }
    return undefined
  }
  await publish(github, 'app-v0.9.0', '0.9.0')

  assert.deepEqual(github.assets('android'), { 'kothai.apk': '0.10.0' })
  assert.equal(github.release('android').name, 'Kothai for Android 0.10.0')
})

test('a run that fails after its upload never lets an older release take the address', async () => {
  // Each call after the upload in turn, until a run has none left to fail.
  for (let failing = 1; ; failing++) {
    const github = fakeGitHub(['app-v0.9.0', 'app-v0.10.0', 'app-v0.11.0'])
    await publish(github, 'app-v0.10.0', '0.10.0')
    const uploadToAndroid = github.release('android').upload_url.split('{')[0]
    let after = -1
    github.intercept = async (method, url) => {
      if (after >= 0) after++
      else if (method === 'POST' && url.startsWith(uploadToAndroid)) after = 0
      return after === failing ? new Response('{}', { status: 502 }) : undefined
    }
    const failed = await publish(github, 'app-v0.11.0', '0.11.0').then(
      () => false,
      () => true,
    )
    github.intercept = undefined
    if (!failed) {
      assert.ok(failing > 3, `only ${failing - 1} calls after the upload were tried`)
      return
    }

    const before = github.assets('android')['kothai.apk']
    for (const older of ['0.9.0', '0.10.0']) {
      await publish(github, `app-v${older}`, older)
      assert.equal(github.assets('android')['kothai.apk'], before, `${older} after a failure at call ${failing}`)
    }
    await publish(github, 'app-v0.11.0', '0.11.0')
    assert.deepEqual(github.assets('android'), { 'kothai.apk': '0.11.0' })
  }
})

test('a tag with no release is refused by name', async () => {
  await assert.rejects(publish(fakeGitHub([]), 'app-v0.9.0', 'nine'), /app-v0\.9\.0/)
})
