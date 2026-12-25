// The connector: Claude, ChatGPT and other assistants search a library and read
// an item from it, over MCP (spec §6 of
// docs/superpowers/specs/2026-12-23-phase-3-search-design.md). Read-only: the
// key that reaches this route reaches no other (router.ts).
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { API_VERSION } from '@kothai/api'
import type { ItemType } from '@kothai/api'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'
import { clip, passageBody } from '../ai/prompts.ts'
import { boardRows } from '../core/db/board.ts'
import type { SeenIn } from '../core/db/found.ts'
import { getItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { applyFilters } from '../data/query.ts'
import { queryMeaning } from '../find/query.ts'
import { CANDIDATES, rerank } from '../find/rerank.ts'
import { search } from '../find/search.ts'
import type { HitPassage } from '../find/search.ts'
import { isSecureRequest } from '../lib/auth.ts'

// What an item is, as an assistant asks: a PDF is a file to anyone outside.
const ITEM_KINDS: Record<string, ItemType> = {
  link: 'link',
  video: 'video',
  image: 'image',
  file: 'pdf',
  note: 'note',
  audio: 'audio',
}
const FIND_KINDS = ['place', 'recipe', 'film', 'book', 'product', 'link']
// A book saved whole is millions of characters, and an assistant's context
// holds a fraction of that.
const FULL_TEXT = 50_000

const ok = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] })

// The SDK turns a throw in a tool into a tool result and prints nothing, so a
// broken index or a busy database reached the assistant as "an error" and the
// operator never saw it. Printed here, then thrown on for the SDK to answer.
const logged =
  <A, R>(tool: (args: A) => Promise<R>) =>
  async (args: A): Promise<R> => {
    try {
      return await tool(args)
    } catch (e) {
      console.error('[mcp]', e)
      throw e
    }
  }

// Stateless: a server and a transport for each request, no session ids. The
// key is the session, and an assistant's next call may come to another process.
export async function handleMcp(userId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  // As the request came in: a reverse proxy that rewrites Host gives internal links.
  // For links only, and a string: a Host that is no host gives a bad link, never a throw.
  const origin = `${isSecureRequest(req) ? 'https' : 'http'}://${req.headers.host}`
  // A cold link: the web opens the passage by id alone, as no cited text comes
  // with it, and SQLite can give a removed passage's id to a new one. Accepted.
  const link = (id: string, passage?: number) =>
    `${origin}/item/${id}${passage === undefined ? '' : `?passage=${passage}`}`

  const server = new McpServer({ name: 'kothai', version: String(API_VERSION) })
  server.registerTool(
    'search',
    {
      description:
        "Search the person's Kothai library (links, videos, pictures, files and notes they saved) by words and by meaning. Each result has the passages that matched and a link that opens the best one.",
      inputSchema: {
        // A leaked key could otherwise send up to 4 MiB a call to the embedder
        // and the re-rank.
        query: z.string().min(1).max(2000),
        kind: z.enum([...Object.keys(ITEM_KINDS), ...FIND_KINDS]).optional(),
        since: z
          .string()
          .refine(s => !Number.isNaN(Date.parse(s)), 'an ISO date')
          .optional()
          .describe('Only what was saved on or after this ISO date'),
        limit: z.number().int().min(1).max(20).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    logged(async ({ query, kind, since, limit = 8 }) => {
      const type = kind && ITEM_KINDS[kind]
      // Narrowed before the search ranks, as the board narrows by its chips:
      // after it, a kind with few items would lose them to newer matches.
      const within =
        type || since
          ? new Set(
              applyFilters(boardRows(userId), { type })
                .filter(r => !since || Date.parse(r.createdAt) >= Date.parse(since))
                .map(r => r.id),
            )
          : undefined
      // More than `limit`: what the model moves up from below it is kept.
      const found = search({
        userId,
        text: query,
        use: 'mcp',
        meaning: await queryMeaning(userId, query),
        kinds: kind && !type ? [kind] : undefined,
        within,
        top: CANDIDATES,
      })
      const hits = await rerank(userId, query, found, limit)
      const results = hits.flatMap(({ itemId, passages }) => {
        const item = getItem(userId, itemId)
        if (!item) return []
        const said = passages.map(p => ({ p, body: passageBody(p, item) })).filter(s => s.body)
        const text = [
          item.summary,
          ...said.map(({ p, body }) => `${where(p, item)}: ${body}`),
          item.url && `Original: ${item.url}`,
          `Saved ${item.createdAt.slice(0, 10)}`,
        ].filter(Boolean)
        // Best first, from search: the first is what the link opens.
        return [{ id: item.id, title: titleOf(item), url: link(item.id, passages[0].id), text: text.join('\n') }]
      })
      return ok({ results })
    }),
  )
  server.registerTool(
    'fetch',
    {
      description: 'Read one item of the library in full, by the id search gave it.',
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true },
    },
    logged(async ({ id }) => {
      const item = getItem(userId, id)
      if (!item)
        return { isError: true, content: [{ type: 'text' as const, text: `There is no item ${id} in this library.` }] }
      // A reel's caption is its site text, and a picture's words are what the
      // vision model read: for most saves, there is no other text to give.
      const text = [
        item.summary,
        item.note && `Note: ${item.note}`,
        item.siteText && `From the page: ${item.siteText}`,
        item.imageText && `In the picture: ${item.imageText}`,
        item.content && clip(item.content.text, FULL_TEXT),
        // Said, or an assistant takes the cut-off end for the whole of it.
        (item.content?.text.length ?? 0) > FULL_TEXT && '(clipped at 50,000 characters)',
      ].filter(Boolean)
      return ok({
        id: item.id,
        title: titleOf(item),
        url: link(item.id),
        text: text.join('\n\n'),
        metadata: {
          original: item.url,
          saved: item.createdAt,
          tags: item.tags,
          found: item.found.map(({ kind, name, city, details }) => ({ kind, name, city, details })),
        },
      })
    }),
  )

  // The Web-standard transport, not the SDK's Node one: that wraps it in
  // @hono/node-server (Phase 1 decided against Hono), whose listener answered a
  // throw with a bare 500 and printed nothing. Here a throw reaches the
  // router's 500, which logs it. The body stays a stream, so the transport's own
  // 4 MiB cap still applies as it reads.
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  try {
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers))
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    // A fixed address, never the request's: Node's parser lets through a Host no
    // URL can be made of ("h:99999"), and the throw named the whole address, a
    // secret address's key included, in the log and the 500. The transport
    // reads neither (no DNS-rebinding check, no sessions).
    const request = new Request('http://localhost/mcp', {
      method: req.method,
      headers,
      body: Readable.toWeb(req) as ReadableStream,
      duplex: 'half',
    } as RequestInit)
    const answer = await transport.handleRequest(request)
    res.writeHead(answer.status, Object.fromEntries(answer.headers))
    if (answer.body) await pipeline(Readable.fromWeb(answer.body as never), res)
    else res.end()
  } finally {
    await server.close()
  }
}

const SEEN: Record<SeenIn, string> = { caption: 'caption', pictures: 'in the pictures', video: 'in the video' }

const titleOf = (item: Item): string => item.title || item.siteTitle || 'Untitled'

// Where in the item a passage is, as a person would say it.
function where(p: HitPassage, item: Item): string {
  if (p.page !== null) return `page ${p.page}`
  if (p.kind === 'note') return 'their note'
  if (p.kind === 'highlight') return 'their highlight'
  if (p.kind === 'image') return 'in the picture'
  if (p.kind === 'card') return 'card'
  // The find's own line says what it is; where it was seen is what it lacks.
  if (p.kind === 'found') return SEEN[item.found.find(f => f.id === p.foundId)?.seenIn ?? 'caption']
  return item.content?.source === 'captions' ? 'caption' : 'text'
}
