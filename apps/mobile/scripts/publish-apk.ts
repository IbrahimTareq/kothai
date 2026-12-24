// Puts a release's APK on GitHub: on the release itself, and at the one address
// the docs link to, https://github.com/IbrahimTareq/kothai/releases/download/android/kothai.apk
//   GITHUB_TOKEN=… node scripts/publish-apk.ts <file> <tag>
import { readFile } from 'node:fs/promises'
import { buildNumber } from '../version.js'

type Asset = { id: number; name: string }
type Release = { id: number; name: string; upload_url: string; assets: Asset[] }

const TITLE = 'Kothai for Android '

export async function publishApk({
  apk,
  tag,
  repo,
  token,
  fetch,
}: {
  apk: Uint8Array
  tag: string
  repo: string
  token: string
  fetch: typeof globalThis.fetch
}): Promise<void> {
  const version = tag.replace(/^app-v/, '')
  const number = buildNumber(version)
  const releases = `https://api.github.com/repos/${repo}/releases`

  function send(method: string, url: string, body?: BodyInit, type = 'application/json') {
    return fetch(url, {
      method,
      body,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2026-03-10',
        ...(body && { 'content-type': type }),
      },
    })
  }

  async function call(...request: Parameters<typeof send>) {
    const res = await send(...request)
    if (!res.ok) throw new Error(`GitHub: ${res.status} on ${request[0]} ${request[1]}: ${await res.text()}`)
    return res.status === 204 ? null : res.json()
  }

  async function find(name: string): Promise<Release | null> {
    const url = `${releases}/tags/${name}`
    const res = await send('GET', url)
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`GitHub: ${res.status} on GET ${url}: ${await res.text()}`)
    return res.json()
  }

  // GitHub cannot overwrite a file, and refuses a second one of the same name.
  // The new one goes up under another name first, so an upload that fails leaves
  // the old download working.
  async function upload(release: Release, name: string): Promise<Asset> {
    const temporary = `new-${name}`
    // Left by a run that stopped halfway; it would block this upload.
    await remove(release.assets.find(a => a.name === temporary))
    return call(
      'POST',
      `${release.upload_url.split('{')[0]}?name=${temporary}`,
      apk as Uint8Array<ArrayBuffer>,
      'application/vnd.android.package-archive',
    )
  }

  async function swap(release: Release, name: string, uploaded: Asset) {
    await remove(release.assets.find(a => a.name === name))
    await call('PATCH', `${releases}/assets/${uploaded.id}`, JSON.stringify({ name }))
  }

  async function remove(asset: Asset | undefined) {
    if (asset) await call('DELETE', `${releases}/assets/${asset.id}`)
  }

  const own = await find(tag)
  if (!own) throw new Error(`No GitHub release for ${tag}`)
  const ownApk = `kothai-${version}.apk`
  await swap(own, ownApk, await upload(own, ownApk))

  // Never "latest": that badge and link belong to the server's releases.
  const details = JSON.stringify({ tag_name: 'android', name: TITLE + version, prerelease: true, make_latest: 'false' })
  // An old release run late would hand out an APK phones refuse to install over
  // the newer one they have. The title says which version is there.
  const isNewer = (release: Release) => buildNumber(release.name.replace(TITLE, '')) > number
  const before: Release = (await find('android')) ?? (await call('POST', releases, details))
  if (isNewer(before)) return
  const uploaded = await upload(before, 'kothai.apk')
  // The upload takes long enough for a newer release to have landed meanwhile.
  const android = await find('android')
  if (!android) throw new Error('The android release was deleted during the upload')
  if (isNewer(android)) return remove(android.assets.find(a => a.id === uploaded.id))
  // The title first: a failure after the swap would leave this APK under the old
  // title, and an older release could then replace it.
  await call('PATCH', `${releases}/${android.id}`, details)
  await swap(android, 'kothai.apk', uploaded)
}

if (import.meta.main) {
  const [file, tag] = process.argv.slice(2)
  const token = process.env.GITHUB_TOKEN
  if (!file || !tag || !token) throw new Error('Usage: GITHUB_TOKEN=… node scripts/publish-apk.ts <file> <tag>')
  await publishApk({ apk: await readFile(file), tag, repo: 'IbrahimTareq/kothai', token, fetch })
}
