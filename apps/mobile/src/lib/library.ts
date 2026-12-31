// The whole library as a file, off the server and back onto it.
import type { ApiError, RestoreResult } from '@kothai/api'
import { Directory, File, Paths } from 'expo-file-system'
import { Platform, Share } from 'react-native'
import { fill, saveAs, unsave } from '../../modules/kothai-share'

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

/** Downloads it and hands it to the person: iPhone's share sheet, which can save it
 * to Files, or on Android where they said to save it. False when they went back. */
export async function keepCopy(url: string, name: string, token: string): Promise<boolean> {
  // Asked first: a library takes minutes to come, and nobody waits for a question.
  const place = Platform.OS === 'android' ? await saveAs(name) : null
  if (Platform.OS === 'android' && !place) return false
  // Where Disconnect looks, should the app be closed before it is deleted here.
  const dir = new Directory(Paths.cache, 'viewer', 'backup')
  dir.create({ idempotent: true, intermediates: true })
  const copy = new File(dir, name)
  try {
    await File.downloadFileAsync(url, copy, { headers: bearer(token), idempotent: true })
    if (place) await fill(place, copy.uri)
    else await Share.share({ url: copy.uri })
    return true
  } catch (e) {
    // An empty or half-written file named as a backup would be trusted as one.
    if (place) await unsave(place).catch(() => {})
    throw e
  } finally {
    if (copy.exists) copy.delete()
  }
}

/** Puts away what was picked: only ever a copy, never the person's own file. iPhone's
 * pickers always hand over a copy, but a file's is not in Paths.cache: looked for
 * there alone, every PDF saved from the add sheet stayed on the phone. Android's file
 * picker hands over the file itself, and its photo picker a copy in the cache. */
export function dropPicked(file: File) {
  if ((Platform.OS === 'ios' || file.uri.startsWith(Paths.cache.uri)) && file.exists) file.delete()
}

/** Streamed from the phone's disk: it can be bigger than the phone's memory. */
export async function sendBackup(url: string, file: File, token: string): Promise<RestoreResult> {
  const { status, body } = await file.upload(url, {
    headers: { ...bearer(token), 'content-type': 'application/octet-stream' },
    sessionType: 'foreground',
  })
  if (status === 200) return JSON.parse(body)
  throw new Refused(whyRefused(body))
}

// It was answered, and nothing was changed. Anything else thrown may have been
// restored all the same.
export class Refused extends Error {}

function whyRefused(body: string): string {
  try {
    return (JSON.parse(body) as ApiError).error
  } catch {
    return 'Your server gave no reason' // a proxy's own page
  }
}
