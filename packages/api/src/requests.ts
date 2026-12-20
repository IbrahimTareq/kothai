// What a client may send, checked by the server as it arrives and shared with
// the web and mobile apps as types. A field the route does not know is dropped.
//
// Values, so kept out of index.ts: the web takes only the types from here, and
// its bundle carries no Zod. The runtime image copies this folder for the server.
//
// A check belongs here when it is about shape. What a value means (is it a link,
// does that space exist) stays with the handler, which knows how to say it.
import { z } from 'zod'

const role = z.enum(['embed', 'vision'])
const models = z.object({ llm: z.string(), embed: z.string(), vision: z.string() }).partial()
const endpoint = z.object({
  baseUrl: z.string(),
  apiKey: z.string().nullish(),
  providerId: z.string().nullish(),
})
const upload = z.object({ name: z.string().optional(), data: z.string().optional() })

export const bodies = {
  save: z.object({ text: z.string() }),
  saveV1: z.object({ url: z.string(), note: z.string().optional() }),
  updateItem: z.object({ tags: z.array(z.string()), mindNote: z.string() }).partial(),
  createSpace: z.object({ name: z.string(), tags: z.array(z.string()).optional(), parentId: z.string().optional() }),
  updateSpace: z
    .object({
      name: z.string(),
      description: z.string(),
      tags: z.array(z.string()),
      parentId: z.string().nullable(),
      canvas: z.unknown(), // cleaned by the server's lib/canvas.ts
    })
    .partial(),
  addToSpace: z.object({ itemId: z.string() }),
  renameChat: z.object({ title: z.string() }),
  ask: z.object({ question: z.string(), image: z.string().nullable(), chatId: z.string().nullable() }).partial(),
  settings: z.object({ remote: models }),
  connectAi: z.object({ endpoint, models: models.optional(), role: role.optional() }),
  disconnectAi: z.object({ role: role.optional() }),
  testAi: endpoint,
  setup: z.object({ skip: z.boolean(), endpoint, remote: models }).partial(),
  telegram: z.object({ botToken: z.string() }),
  backups: z.object({ enabled: z.boolean() }),
  prioritize: z.object({ ids: z.array(z.string()) }),
  wipe: z.object({ confirm: z.string() }),
  import: upload.extend({ source: z.string().nullish(), files: z.array(upload).optional() }),
}

export type Body<K extends keyof typeof bodies> = z.infer<(typeof bodies)[K]>
