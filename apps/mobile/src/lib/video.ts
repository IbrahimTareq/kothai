// The page a YouTube video plays in on the phone. It holds YouTube's frame, as
// the web does (apps/web/components/Player.tsx), and passes messages both ways.

const YOUTUBE = 'https://www.youtube-nocookie.com'

// Who is playing it. YouTube refuses a player that will not say, and asks an app
// for its id written as an address.
export const VIDEO_PAGE = 'https://app.kothai.mobile'

/** `id` is checked where it is read (youtubeVideoId), so it is safe in the page. */
export function videoPage(id: string, start: number): string {
  const query = new URLSearchParams({
    start: String(Math.floor(start)),
    autoplay: '1',
    enablejsapi: '1',
    playsinline: '1',
    rel: '0',
    origin: VIDEO_PAGE,
  }).toString()
  return `<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body{margin:0;height:100%;background:#000}iframe{display:block;border:0;width:100%;height:100%}</style>
<iframe src="${YOUTUBE}/embed/${id}?${query.replaceAll('&', '&amp;')}" title="Video"
  allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>
<script>
const frame = document.querySelector('iframe')
const tell = message => frame.contentWindow.postMessage(JSON.stringify(message), '${YOUTUBE}')
const command = (func, ...args) => tell({ event: 'command', func, args })
frame.onload = () => tell({ event: 'listening' })
addEventListener('message', e => {
  if (e.origin !== '${YOUTUBE}' || e.source !== frame.contentWindow) return
  let time
  try { time = JSON.parse(e.data).info.currentTime } catch { return }
  if (typeof time === 'number') ReactNativeWebView.postMessage(String(time))
})
</script>`
}

/** What a press on YouTube's own links opens outside the app: anything but the page. */
export const leaves = (url: string) => /^https?:/.test(url) && new URL(url).origin !== VIDEO_PAGE

export const TIKTOK = 'https://www.tiktok.com/player/v1/'

/** TikTok's player in a page of the app's own. Opened by itself on a phone, it is an
 * advert for TikTok's app. */
export const tiktokPage = (player: string) => `<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:#000}iframe{display:block;border:0;width:100%;height:100%}</style>
<iframe src="${player}?autoplay=1&amp;rel=0&amp;description=0&amp;music_info=0" title="Video"
  allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>
<script>
const pause = () => document.querySelector('iframe').contentWindow
  .postMessage({ 'x-tiktok-player': true, type: 'pause' }, 'https://www.tiktok.com')
</script>`

/** Instagram's own player for a reel or TikTok's for a video, or null for anything
 * that is neither. The code is checked, so the address goes to that post and
 * nowhere else. */
export function reelPlayer(url: string | null, type: string): string | null {
  const [, tiktok] =
    /^https:\/\/(?:www\.)?tiktok\.com\/(?:@[\w.-]*\/)?video\/(\d{8,25})(?:[/?#]|$)/.exec(url ?? '') ?? []
  if (tiktok) return `${TIKTOK}${tiktok}`
  const [, kind, code] =
    /^https:\/\/(?:www\.)?instagram\.com\/(reels?|tv|p)\/([\w-]{5,40})(?:[/?#]|$)/.exec(url ?? '') ?? []
  // A post is a photo as often as not, and only a video has anything to play.
  if (!code || (kind === 'p' && type !== 'video')) return null
  return `https://www.instagram.com/${kind === 'p' ? 'p' : 'reel'}/${code}/embed/`
}
