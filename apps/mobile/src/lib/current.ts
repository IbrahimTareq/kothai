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
  // `now` is whose answers count, `stored` what the phone holds a key for: they
  // differ while a new connection is being stored, which can fail.
  let now: C | null = null
  let stored: C | null = null
  // Why the last connection was left, until another is stored.
  let left: string | null = null
  return {
    start: (at: C | null) => {
      now = stored = at
    },
    is: (at: C | null) => at === now,
    // Answers the connection this one replaces.
    async signIn(next: C): Promise<C | null> {
      // Before it is stored: a 401 to the old key meanwhile would clear the new one.
      now = next
      try {
        await store(next)
      } catch (e) {
        // A newer sign-in may have begun since, and then this one says nothing.
        if (now === next) {
          now = stored
          // Left while this was being stored, the old library was still on screen.
          if (!now && left !== null) show(null, left)
        }
        throw e
      }
      const old = stored
      stored = next
      left = null
      show(next, '')
      return old
    },
    // `at` is the connection being left, which may not be the current one any
    // more. Left already, it is only given its reason: Disconnect removes the
    // key first, and a 401 because of that can get here before it does.
    async leave(at: C | null, reason: string) {
      if (now && now !== at) return
      now = stored = null
      left = reason
      await clear()
      if (!now) show(null, reason)
    },
  }
}
