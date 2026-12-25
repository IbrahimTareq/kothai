// Which video a link is, for the server that reads its captions and the web and
// the phone that play it.

/** A YouTube link's video id, or null for anything that is not one video. The id
 * is checked, so what is built from it goes to that video and nowhere else. */
export function youtubeVideoId(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (!/^https?:$/.test(u.protocol)) return null
  const id = (v: string | null | undefined): string | null => (/^[\w-]{6,20}$/.test(v || '') ? (v ?? null) : null)
  const host = u.hostname.replace(/^(www|m)\./, '')
  if (host === 'youtu.be') return id(u.pathname.slice(1).split('/')[0])
  if (host === 'youtube.com' || host === 'music.youtube.com') {
    if (u.pathname === '/watch') return id(u.searchParams.get('v'))
    // /shorts/, /embed/, /live/ and the legacy /v/ all carry the id inline.
    const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)
    if (m) return id(m[1])
  }
  return null
}
