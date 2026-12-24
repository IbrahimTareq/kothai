// Which connection the phone is on. What a server answers can arrive after the
// phone has left it: a late 401 from the old one signed the phone out of the new.
export function keepCurrent<C>({
  store,
  clear,
  show,
}: {
  store: (at: C) => Promise<void>
  clear: () => Promise<void>
  show: (at: C | null, reason: string) => void
}) {
  let now: C | null = null
  return {
    start: (at: C | null) => {
      now = at
    },
    is: (at: C | null) => at === now,
    // Answers the connection this one replaces.
    async signIn(next: C): Promise<C | null> {
      const old = now
      // Before it is stored: a 401 to the old key meanwhile would clear the new one.
      now = next
      try {
        await store(next)
      } catch (e) {
        now = old
        throw e
      }
      show(next, '')
      return old
    },
    // `at` is the connection being left, which may not be the current one any
    // more. Left already, it is only given its reason: Disconnect removes the
    // key first, and a 401 because of that can get here before it does.
    async leave(at: C | null, reason: string) {
      if (now && now !== at) return
      now = null
      await clear()
      if (!now) show(null, reason)
    },
  }
}
