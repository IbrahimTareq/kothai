import type { QueryClient } from '@tanstack/react-query'
import { Directory, Paths } from 'expo-file-system'
import { Image } from 'expo-image'

// Everything of a library kept on this phone, for when it leaves that server.
export async function forgetLibrary(client: QueryClient) {
  client.clear()
  await Promise.all([Image.clearMemoryCache(), Image.clearDiskCache()])
  const viewer = new Directory(Paths.cache, 'viewer')
  if (viewer.exists) viewer.delete()
}
