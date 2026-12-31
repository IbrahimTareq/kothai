import { requireNativeModule } from 'expo'

// What happened to one save; the same cases as the cores' Outcome
// (ios/Core/Outbox.swift, android/…/Outbox.kt).
export type Outcome =
  | { kind: 'saved' | 'alreadySaved'; id: string }
  | { kind: 'refused'; message: string }
  | { kind: 'signedOut' }
  | { kind: 'unreachable' }

// `keyId` is what removes the key from the server on Disconnect.
export type Credentials = { server: string; token: string; keyName: string; keyId: string }

const native = requireNativeModule('KothaiShare')

export const setCredentials = (c: Credentials): Promise<void> =>
  native.setCredentials(c.server, c.token, c.keyName, c.keyId)
export const clearCredentials = (): Promise<void> => native.clearCredentials()
export const connected = (): Promise<Credentials | null> => native.connected()
// Both go through the outbox, as a share does: offline, they wait there. Text
// that is one link is saved as a link, anything else as a note.
export const save = (text: string): Promise<Outcome> => native.save(text)
export const saveFile = (uri: string, name: string, mime: string): Promise<Outcome> => native.saveFile(uri, name, mime)
// What a picked file is called where it came from.
export const nameOf = (uri: string): Promise<string | null> => native.nameOf(uri)
// How many wait to go to this server.
export const pending = (): Promise<number> => native.pending()
// The server each save made while connected to another one is for. They stay
// until that one is connected again, or `adopt` makes them this one's.
export const elsewhere = (): Promise<string[]> => native.elsewhere()
export const adopt = (): Promise<void> => native.adopt()
export const drain = (): Promise<Outcome[]> => native.drain()
// The last 5 answered saves, newest first.
export const recent = (): Promise<Outcome[]> => native.recent()
// Shows a PDF in the system's viewer. False when nothing here can read one.
export const openFile = (path: string): Promise<boolean> => native.openFile(path)
// Android only; iPhone's share sheet saves to Files. Asks where to save a file of this
// name, and makes it, empty: the place to `fill`, or to `unsave` when there is nothing
// to put in it. Null when the person went back.
export const saveAs = (name: string): Promise<string | null> => native.saveAs(name)
export const fill = (place: string, path: string): Promise<void> => native.fill(place, path)
export const unsave = (place: string): Promise<boolean> => native.unsave(place)
