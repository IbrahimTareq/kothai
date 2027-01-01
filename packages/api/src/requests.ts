// What a client may send, checked by the server as it arrives and shared with
// the web and mobile apps as types. A field the route does not know is dropped.
//
// Values, so kept out of index.ts: the web takes only the types from here, and
// its bundle carries no Zod. The runtime image copies this folder for the server.
//
// A check belongs here when it is about shape. What a value means (is it a link,
// does that space exist) stays with the handler, which knows how to say it.
import { z } from 'zod'

const role = z.enum(['embed', 'vision', 'speech'])
const keyScope = z.enum(['save', 'full', 'mcp'])
const models = z.object({ llm: z.string(), embed: z.string(), vision: z.string(), speech: z.string() }).partial()
// A pile is 20; the rest is room for a client that decides several at once.
const pileIds = z.array(z.string()).max(100)
// The server's own list, not a pattern: an unknown zone throws wherever a time is
// worked out in it, and the backup timer is no place to find that out.
const isZone = (zone: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: zone }))
  } catch {
    return false
  }
}
const upload = z.object({ name: z.string().optional(), data: z.string().optional() })

export const bodies = {
  signIn: z.object({
    email: z.string().max(320),
    password: z.string().max(1024),
    // Asks for a key of this name instead of a session cookie.
    keyName: z.string().trim().min(1).max(100).optional(),
    // That key's scope: `save` unless asked otherwise. Never `mcp`: that key is
    // made in Settings, named for its assistant and shown with its secret
    // address's warning. Sharing createKey's list let sign-in mint one (Task 14).
    scope: z.enum(['save', 'full']).optional(),
  }),
  // Creates the account, with the code from the server's log.
  setup: z.object({ code: z.string().max(1024), email: z.string().max(320), password: z.string().max(1024) }),
  changePassword: z.object({ current: z.string().max(1024), password: z.string().max(1024) }),
  acceptInvite: z.object({ token: z.string().max(100), email: z.string().max(320), password: z.string().max(1024) }),
  setPassword: z.object({ token: z.string().max(100), password: z.string().max(1024) }),
  // The code in a QR, swapped for a full key. In the body, never a query string,
  // which proxies write to their logs.
  usePhoneCode: z.object({ code: z.string().max(100), keyName: z.string().trim().min(1).max(100) }),
  createKey: z.object({ name: z.string().trim().min(1).max(100), scope: keyScope }),
  // A link, or a note's text. A file is not JSON: it is sent as the body itself.
  saveItem: z.union([z.object({ url: z.string(), note: z.string().nullish() }), z.object({ text: z.string() })]),
  updateItem: z.object({ tags: z.array(z.string()), note: z.string() }).partial(),
  // Offsets into the item's saved text.
  addHighlight: z.object({ start: z.number().int().min(0), end: z.number().int().min(1) }),
  // What a person chose of a pile, and the same again to undo it.
  declutter: z.object({ keep: pileIds, letGo: pileIds }),
  hideBringBack: z.object({ week: z.string().max(10) }),
  createSpace: z.object({ name: z.string(), tags: z.array(z.string()).optional(), parentId: z.string().optional() }),
  updateSpace: z
    .object({
      name: z.string(),
      description: z.string(),
      tags: z.array(z.string()),
      parentId: z.string().nullable(),
      auto: z.boolean(),
      canvas: z.unknown(), // cleaned by the server's lib/canvas.ts
    })
    .partial(),
  renameChat: z.object({ title: z.string() }),
  ask: z
    .object({
      question: z.string(),
      image: z.string().nullable(),
      chatId: z.string().nullable(),
      itemId: z.string().nullable(), // asks about this save alone
    })
    .partial(),
  // `configured` ends first run without connecting anything.
  settings: z.object({ models, configured: z.literal(true) }).partial(),
  // A key alone is enough when it says whose it is. `providerId` when the person
  // said, or for Ollama; `baseUrl` for an address of their own.
  connectAi: z.object({ key: z.string().max(1000), providerId: z.string(), baseUrl: z.string(), role }).partial(),
  disconnectAi: z.object({ role: role.optional() }),
  backups: z
    .object({
      enabled: z.boolean(),
      every: z.enum(['day', 'week', 'month']),
      weekday: z.number().int().min(0).max(6), // 0 is Sunday
      // One field, so an hour is never read in a zone it was not picked in.
      time: z.object({ hour: z.number().int().min(0).max(23), zone: z.string().refine(isZone, 'Unknown time zone.') }),
      keep: z.number().int().min(1).max(100),
    })
    .partial()
    .refine(body => Object.keys(body).length > 0, 'Nothing to change.'),
  prioritize: z.object({ ids: z.array(z.string()) }),
  wipe: z.object({ confirm: z.string() }),
  import: upload.extend({ source: z.string().nullish(), files: z.array(upload).optional() }),
}

export type Body<K extends keyof typeof bodies> = z.infer<(typeof bodies)[K]>
