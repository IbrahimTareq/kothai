// What goes into an embedding model: the text, the prefix its training expects,
// and no more tokens than its batch holds. Out of prompts.ts, whose prompts
// are for models that answer.
import { clip } from './prompts.ts'

// EmbeddingGemma is prompt-instructed: it was trained with task-specific
// prefixes and expects them at inference time. Embedding a query and a
// document through the same raw-text path — which is what happened here
// before — asks the model to place a question and an answer in the same
// region of the space, when the whole point of the training scheme is that
// they are different KINDS of text and should be encoded differently.
//
// The templates are Google's published ones for the retrieval task:
//   query    → "task: search result | query: {q}"
//   document → "title: none | text: {body}"
// ("title: none" is the documented form for a document with no separate
// title; notes have titles, but they are LLM-generated labels rather than the
// document titles the template means, and they are already inside the body.)
//
// This is keyed on the MODEL, not on the provider, because the template is
// model-specific rather than provider-specific. Locally the embed role can be
// EmbeddingGemma or GTE-Large, and GTE is not prompt-instructed — prefixing
// it would just push 25 characters of boilerplate into every vector. Remotely
// the endpoint may be serving anything at all (nomic, bge, an OpenAI
// text-embedding-*), so the same name check applies there: the remote path
// prefixes when, and only when, the configured model name says EmbeddingGemma.
// Getting it wrong in the "no prefix" direction costs some retrieval quality;
// getting it wrong in the "prefix anyway" direction corrupts every vector, so
// the check fails closed.
const PROMPTED_EMBED_MODEL = /embedding[-_ ]?gemma/i

export function isPromptedEmbedModel(model: string | null | undefined): boolean {
  return PROMPTED_EMBED_MODEL.test(model || '')
}

// Embedding models run a fixed batch size — EmbeddingGemma's is 1024 tokens —
// and overflowing it is a hard failure, not a truncation: "batch overflow:
// number of tokens in input line (1032) exceeds batch size (1024)", and the
// note silently ends up with no vector at all. A character budget cannot
// prevent that, because characters are not tokens: 4000 chars of English is
// about 1000 tokens, but 4000 chars of Arabic or emoji is several times that.
// This matters more now than it used to — a note's embed input grew to
// include its article body, and a YouTube transcript is 8000 chars by design.
//
// The estimate is deliberately pessimistic. Undershooting costs a little of
// the tail of one long note; overshooting costs the note its entire vector.
const EMBED_TOKEN_BUDGET = 880 // of 1024, leaving room for the prefix and specials

function tokenCost(code: number): number {
  // Latin text averages ~4 chars/token; 3.6 is that with margin. Anything
  // outside ASCII (CJK, Arabic, and each half of an emoji's surrogate pair)
  // is charged a full token, which is roughly what these tokenizers do.
  return code < 128 ? 1 / 3.6 : 1
}

// Truncate to an estimated token budget, never splitting a surrogate pair.
export function clipToTokens(text: string, maxTokens = EMBED_TOKEN_BUDGET): string {
  const s = text || ''
  let cost = 0
  for (let i = 0; i < s.length; i++) {
    cost += tokenCost(s.charCodeAt(i))
    if (cost > maxTokens) return clip(s, i)
  }
  return s
}

export function embedInput(
  text: string | null | undefined,
  { mode = 'document', model = '', title = '' }: { mode?: 'document' | 'query'; model?: string; title?: string } = {},
): string {
  const body = (text || '').trim()
  const head = title.trim()
  if (!isPromptedEmbedModel(model)) return head ? `${head}\n${body}` : body
  return mode === 'query' ? `task: search result | query: ${body}` : `title: ${head || 'none'} | text: ${body}`
}
