import type { QueryClient } from '@tanstack/react-query'
import { Directory, Paths } from 'expo-file-system'
import { Image } from 'expo-image'

// Everything of a library kept on this phone, for when it leaves that server. The
// server's answers are not here, since none are kept (kothai-share, keepNoCopies),
// nor photos being saved, which are still to be sent (ui/AddSheet.tsx).
export async function forgetLibrary(client: QueryClient) {
  client.clear()
  await forgetFiles()
}

// The library was erased, or another put in its place: every screen asks again.
export async function startOver(client: QueryClient) {
  await forgetFiles()
  await client.resetQueries()
}

async function forgetFiles() {
  await Promise.all([Image.clearMemoryCache(), Image.clearDiskCache()])
  const viewer = new Directory(Paths.cache, 'viewer')
  if (viewer.exists) viewer.delete()
}
