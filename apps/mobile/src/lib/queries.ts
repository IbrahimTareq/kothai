import { ApiRequestError } from '@kothai/api'
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'

// The cache of one connection. Clearing a cache does not stop a change already
// on its way, which then writes to it, so the next connection gets its own.
export function libraryClient(isCurrent: () => boolean, leave: (reason: string) => void) {
  // The key was removed on the server. Nothing here works without it, and
  // unsent saves wait on the phone for the next sign-in.
  const onError = (e: Error) => {
    if (!(e instanceof ApiRequestError) || e.status !== 401 || !isCurrent()) return
    client.clear()
    leave('This phone was signed out. Connect again to carry on')
  }
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        // Asking again cannot turn a refusal into an answer.
        retry: (n, e) => n < 2 && !(e instanceof ApiRequestError && e.status >= 400 && e.status < 500),
      },
    },
  })
  return client
}
