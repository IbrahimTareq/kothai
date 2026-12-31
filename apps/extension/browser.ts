// The browser's extension API, as far as this uses it. Written out rather than
// taken from @types/chrome: it is a handful of calls, and a package needs asking for.
interface Origins {
  origins: string[]
}

interface Chrome {
  permissions: Record<'request' | 'contains' | 'remove', (what: Origins) => Promise<boolean>>
  runtime: {
    sendMessage(message: unknown): Promise<unknown>
    onMessage: { addListener(fn: (message: unknown, from: unknown, reply: (answer: unknown) => void) => boolean): void }
  }
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>
      set(values: Record<string, unknown>): Promise<void>
      remove(key: string): Promise<void>
    }
  }
  tabs: {
    query(which: { active: boolean; currentWindow: boolean }): Promise<{ url?: string }[]>
    create(tab: { url: string }): Promise<unknown>
  }
}

export const { chrome } = globalThis as unknown as { chrome: Chrome }
