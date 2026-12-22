import { requireNativeModule } from 'expo'

// What happened to one save; the same cases as Core's Outcome (ios/Core/Outbox.swift).
export type Outcome =
  | { kind: 'saved' | 'alreadySaved'; id: string }
  | { kind: 'refused'; message: string }
  | { kind: 'signedOut' }
  | { kind: 'unreachable' }

const native = requireNativeModule('KothaiShare')

export const setCredentials = (c: { server: string; token: string; keyName: string }): Promise<void> =>
  native.setCredentials(c.server, c.token, c.keyName)
export const clearCredentials = (): Promise<void> => native.clearCredentials()
export const connected = (): Promise<{ server: string; keyName: string } | null> => native.connected()
// Goes through the outbox, as a share does: offline, it waits there.
export const saveNote = (text: string): Promise<Outcome> => native.saveNote(text)
export const pending = (): Promise<number> => native.pending()
export const drain = (): Promise<Outcome[]> => native.drain()
// The last 5 answered saves, newest first.
export const recent = (): Promise<Outcome[]> => native.recent()
