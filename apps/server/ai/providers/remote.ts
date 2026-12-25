// Remote inference over an OpenAI-compatible HTTP endpoint — Ollama,
// llama.cpp server, vLLM, OpenAI, OpenRouter, anything speaking /v1.
//
// Prompts and result normalisation come from the shared pure modules, so a
// note classified here was asked the same question and filtered the same way
// as one classified by the on-device provider this replaced.
//
// Each role calls its own endpoint (remote-endpoint.ts); roles naming the same
// URL and key share one. Credentials arrive from config and are never persisted
// or echoed back by any API response. Model NAMES come from settings, because
// they are the user's choice and vary per endpoint.
import { ROLES } from '../roles.ts'
import type { Role, RoleStatus } from '../roles.ts'
import type { RemoteEndpoint } from './remote-endpoint.ts'
import { createGate } from './remote-gate.ts'
import { pictureUrl } from './picture-url.ts'
import { createSpeech } from './remote-speech.ts'
import {
  CLASSIFY_SCHEMA,
  DESCRIBE_IMAGE_PROMPT,
  classifySystemPrompt,
  classifyUserPrompt,
  answerSystemPrompt,
  answerUserPrompt,
} from '../prompts.ts'
import { clipToTokens, embedInput } from '../embed-input.ts'
import { EXTRACT_PROMPT, EXTRACT_SCHEMA, normaliseExtraction } from '../extract.ts'
import type { ExtractArgs, Extraction } from '../extract.ts'
import { KEY_POINTS_PROMPT, parsePoints } from '../points.ts'
import { normaliseClassification, stripThinking } from '../normalise.ts'
import { suits } from '@kothai/api/models'
import { RERANK_PROMPT, candidateList, parseRerank } from '../rerank.ts'
import type { Candidate } from '../rerank.ts'
import { planFor } from '../plan.ts'
import { postJson, TIMEOUTS, RemoteError } from './remote-http.ts'
import type {
  Aggregate,
  AnswerArgs,
  AnswerStreamArgs,
  ClassifyArgs,
  DescribeImageArgs,
  EmbedOptions,
  ModelOption,
  ModelSelection,
  Provider,
  ProviderStatus,
  ValidationResult,
} from './types.ts'

// Everything below the transport arrives as `unknown`: postJson hands back
// whatever the endpoint sent, which is the reason this guard exists
// at all. Local rather than shared: apps/server/lib/ is the security floor and a
// guard added there needs a test that fails without it (CLAUDE.md).
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

// Factory rather than module-level state so tests can drive several
// independent instances against a throwaway server. The one instance the
// facade resolves lives in remote-singleton.ts.
interface RemoteProviderOptions {
  endpoints: Record<Role, RemoteEndpoint>
  models: ModelSelection
}

export function createRemoteProvider({ endpoints, models }: RemoteProviderOptions) {
  const modelFor = (role: Role) => (models?.[role] || '').trim()
  const gate = createGate(endpoints, modelFor)
  const { endpointOf, distinct, roleCircuits, guard, recordSuccess, recordFailure, call, chat, textOf } = gate

  // Only its own: OpenRouter lists its speech models apart, and four hundred
  // chat models are no suggestion.
  const speechModels = () => endpointOf.speech?.catalogue.filter(id => suits('speech', id))

  // A short question on the way to an answer: the re-rank, and what is wanted.
  async function aside(system: string, user: string): Promise<string> {
    const ep = guard('llm')
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]
    const req = { model: modelFor('llm'), messages, reasoning_effort: 'none' } // as classify asks
    // Its own short budget and no retries. On classify's, meant for a background
    // job, Ask waited 60 s plus three retries with backoff before it could fall
    // back to search order.
    //
    // Not through `call`: its failures are not recorded on the breakers. The
    // endpoint's is shared by every role, and MCP makes no answer call to reset
    // it, so five failed MCP re-ranks opened it and Ask's answer, classify and
    // extract were refused for a minute. guard() above still refuses a re-rank
    // while the breaker is open, so a down endpoint costs it no wait.
    return textOf(await chat(ep, req, TIMEOUTS.rerank, 0))
  }

  return {
    ...createSpeech(gate, endpoints.speech, () => modelFor('speech')),

    roleEnabled: (role: Role) => Boolean(endpointOf[role]) && Boolean(modelFor(role)),

    available: () => distinct().some(ep => ep.circuit.allow()),

    validateModel(role: Role, key: string): ValidationResult {
      const k = (key || '').trim()
      // Empty is how a role is switched off: a blank name is the only "off"
      // there is. Rejecting it left a
      // Railway install stuck with vision naming a text-only model and no way
      // to clear it — every thumbnail drew a 400 from Ollama.
      if (!k) return { ok: true }
      if (k.length > 200) return { ok: false, error: `${role} model name is too long` }
      // Deliberately a warning, not a rejection: the catalogue can be stale
      // or unavailable, and saving settings must not depend on the endpoint
      // being up right now.
      // Checked against the list that actually covers this role, or the
      // correct embedding id would be warned about for missing a chat list it
      // was never going to be in.
      const ep = endpointOf[role]
      const all = role === 'speech' ? speechModels() : ep?.catalogue
      const list = (role === 'embed' && ep?.embedCatalogue.length ? ep.embedCatalogue : all) || []
      if (list.length && !list.includes(k))
        return { ok: true, warning: `"${k}" is not listed by the endpoint — saving anyway.` }
      return { ok: true }
    },

    async listModels(): Promise<Record<Role, ModelOption[]>> {
      // An endpoint still starting when init() ran answers with no models, and
      // that empty list used to be cached for the life of the process: on
      // Railway, Ollama pulls for minutes while Kothai boots in seconds, and the
      // picker stayed empty until a restart. The circuit bounds the re-probing.
      await Promise.all(distinct().map(ep => (!ep.catalogue.length && ep.circuit.allow() ? ep.probe() : null)))
      const asOpts = (ids: string[] = []): ModelOption[] => ids.map(id => ({ key: id, label: id }))
      const { llm, embed, vision } = endpointOf
      return {
        llm: asOpts(llm?.catalogue),
        embed: asOpts(embed?.embedCatalogue.length ? embed.embedCatalogue : embed?.catalogue),
        vision: asOpts(vision?.catalogue),
        speech: asOpts(speechModels()),
      }
    },

    // Each distinct endpoint is probed once, however many roles name it.
    async init() {
      await Promise.all(distinct().map(ep => ep.probe()))
    },

    async applySettings(patch: ModelSelection) {
      if (patch.embed !== undefined && patch.embed !== models?.embed) gate.forgetEmbed()
      models = { ...models, ...patch }
    },

    async shutdown() {},

    statusSnapshot(): ProviderStatus {
      // Named per role rather than accumulated into an empty object: a
      // Record<Role, RoleStatus> cannot be built up key by key without
      // asserting it is complete before it is.
      const statusFor = (role: Role): RoleStatus => {
        const model = modelFor(role)
        const ep = endpointOf[role]
        if (!ep || !model) return { state: 'off', progress: 0, message: '', model }
        if (!ep.circuit.allow()) return { state: 'error', progress: 0, message: ep.circuit.reason, model }
        if (ep.probeError) return { state: 'error', progress: 0, message: ep.probeError, model }
        if (!roleCircuits[role].allow())
          return { state: 'error', progress: 0, message: roleCircuits[role].reason, model }
        return { state: 'ready', progress: 100, message: 'Ready', model }
      }
      const roles: Record<Role, RoleStatus> = {
        llm: statusFor('llm'),
        embed: statusFor('embed'),
        vision: statusFor('vision'),
        speech: statusFor('speech'),
      }
      // No endpoint configured at all is AI-free mode, not a fault.
      const anyOn = ROLES.some(r => roles[r].state !== 'off')
      const broken = ROLES.find(r => roles[r].state === 'error')
      const ep = broken && endpointOf[broken]
      const aggregate: Aggregate =
        anyOn && broken && ep
          ? { state: 'error', progress: 0, message: ep.probeError || ep.circuit.reason || roles[broken].message }
          : { state: 'ready', progress: 100, message: 'Ready' }
      return { roles, aggregate }
    },

    // `mode` ('document' | 'query') selects the task prefix for
    // prompt-instructed embedding models, because the endpoint may well be
    // serving EmbeddingGemma — but keyed on
    // the configured model NAME, since it may equally be serving nomic, bge
    // or an OpenAI text-embedding-*, none of which want the prefix. See
    // embed-input.ts's embedInput.
    async embedText(text: string, { mode = 'document', title = '' }: EmbedOptions = {}): Promise<number[]> {
      const ep = guard('embed')
      // The title is clipped on its own, to what the text's budget leaves over:
      // nothing bounds a title, and a long one would have the model refuse
      // every paragraph under it.
      const input = { mode, model: modelFor('embed'), title: clipToTokens(title, 100) }
      const clean = embedInput(clipToTokens(text), input) || ' '
      const res = await call('embed', ep, () =>
        postJson(
          ep.baseUrl,
          '/embeddings',
          { model: modelFor('embed'), input: clean },
          { apiKey: ep.apiKey, timeoutMs: TIMEOUTS.embed },
        ),
      )
      const data = isRecord(res) ? res.data : null
      const first: unknown = Array.isArray(data) ? data[0] : null
      const embedding = isRecord(first) ? first.embedding : null
      return Array.isArray(embedding) ? embedding : []
    },

    async classify({ text, now, knownTags = [], candidateTags = [] }: ClassifyArgs) {
      const ep = guard('llm')
      const messages = [
        { role: 'system', content: classifySystemPrompt({ now, knownTags, candidateTags }) },
        { role: 'user', content: classifyUserPrompt({ text }) },
      ]
      // As little reasoning as the model allows — see remote-http.ts's withLeastReasoning.
      const req = { model: modelFor('llm'), messages, reasoning_effort: 'none' }
      let raw = ''
      try {
        // Probe json_schema outside call() so a 400 "unsupported" does not open the circuit
        // before the plain retry. `strict`: Anthropic's endpoint 400s without it, and
        // refuses json_object outright.
        raw = textOf(
          await chat(
            ep,
            {
              ...req,
              response_format: {
                type: 'json_schema',
                json_schema: { name: 'classification', strict: true, schema: CLASSIFY_SCHEMA },
              },
            },
            TIMEOUTS.classify,
          ),
        )
        recordSuccess('llm', ep)
      } catch (e) {
        // Not every OpenAI-compatible server implements json_schema. A 400 is
        // the usual "I don't know this field" answer — retry once with plain
        // prompting rather than losing the classification entirely. That
        // retry is the ONLY outcome that must not trip the breaker; every
        // other failure (network, auth, 5xx, rate limit) is a genuine signal
        // and must still be recorded, or a dead endpoint never opens the
        // circuit — classify() is the backlog's dominant call, so if its
        // failures never reach the circuit, the enrich queue never halts.
        if (!(e instanceof RemoteError) || e.code !== 'bad_request') {
          if (e instanceof RemoteError) recordFailure('llm', ep, e)
          throw e
        }
        raw = textOf(await call('llm', ep, () => chat(ep, req, TIMEOUTS.classify)))
      }
      // Annotated, not narrowed: normaliseClassification's own parameter type
      // is all-optional and all-unknown precisely because this is the model's
      // raw answer, so a guard here would only re-decide what it already does.
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''))
      } catch {
        parsed = {}
      }
      return normaliseClassification(parsed, text)
    },

    async describeImage({ absPath, prompt }: DescribeImageArgs): Promise<string> {
      const ep = guard('vision')
      const url = await pictureUrl(absPath)
      const res = await call('vision', ep, () =>
        chat(
          ep,
          {
            model: modelFor('vision'),
            reasoning_effort: 'none',
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompt || DESCRIBE_IMAGE_PROMPT },
                  { type: 'image_url', image_url: { url } },
                ],
              },
            ],
          },
          TIMEOUTS.vision,
        ),
      )
      // A reasoning model's <think> block must not become the note's
      // description or its embedding input.
      return stripThinking(textOf(res))
    },

    async answer({ question, contextNotes, history = [], canShow }: AnswerArgs): Promise<string> {
      const ep = guard('llm')
      const res = await call('llm', ep, () =>
        chat(
          ep,
          {
            model: modelFor('llm'),
            messages: [
              { role: 'system', content: answerSystemPrompt(canShow) },
              { role: 'user', content: answerUserPrompt({ question, contextNotes, history }) },
            ],
          },
          TIMEOUTS.answer,
        ),
      )
      return textOf(res)
    },

    async keyPoints(text: string): Promise<string[]> {
      const ep = guard('llm')
      const messages = [
        { role: 'system', content: KEY_POINTS_PROMPT },
        { role: 'user', content: text },
      ]
      // As little reasoning as the model allows, as classify asks.
      const req = { model: modelFor('llm'), messages, reasoning_effort: 'none' }
      return parsePoints(textOf(await call('llm', ep, () => chat(ep, req, TIMEOUTS.classify))))
    },

    async rerank(question: string, candidates: Candidate[]): Promise<number[] | null> {
      const raw = await aside(RERANK_PROMPT, `Question: ${question}\n\nPassages:\n${candidateList(candidates)}`)
      return parseRerank(raw, new Set(candidates.map(c => c.n)))
    },

    plan: (question, history, spaces) => planFor(aside, question, history, spaces),

    // One call for what a save names and shows. Without a vision model it reads
    // the text alone: the pictures are dropped, not sent to a model that cannot
    // see them.
    async extract({ text, pictures }: ExtractArgs): Promise<Extraction> {
      const role: Role = pictures.length && this.roleEnabled('vision') ? 'vision' : 'llm'
      const ep = guard(role)
      const sent = role === 'vision' ? pictures : []
      const content: Record<string, unknown>[] = [{ type: 'text', text: text || '(no text)' }]
      for (const pic of sent) {
        const url = await pictureUrl(pic.absPath)
        // A slide is often small print: at 'low', fifteen projects were a grey blur.
        const detail = pic.label.startsWith('Slide') ? 'high' : 'low'
        content.push({ type: 'text', text: pic.label }, { type: 'image_url', image_url: { url, detail } })
      }
      const messages = [
        { role: 'system', content: EXTRACT_PROMPT },
        { role: 'user', content },
      ]
      const req = { model: modelFor(role), messages, reasoning_effort: 'none' }
      let raw = ''
      try {
        // As classify: the json_schema probe runs outside call() so a 400
        // "unsupported" does not open the circuit before the plain retry.
        raw = textOf(
          await chat(
            ep,
            {
              ...req,
              response_format: {
                type: 'json_schema',
                json_schema: { name: 'extraction', strict: true, schema: EXTRACT_SCHEMA },
              },
            },
            TIMEOUTS.vision,
          ),
        )
        recordSuccess(role, ep)
      } catch (e) {
        // A 400 is the usual "I don't know json_schema" answer, retried once
        // with plain prompting. That retry is the ONLY outcome that must not
        // trip the breaker; every other failure (network, auth, 5xx, rate
        // limit) is a genuine signal and must still be recorded, or a dead
        // endpoint never opens the circuit and the extract queue never halts.
        if (!(e instanceof RemoteError) || e.code !== 'bad_request') {
          if (e instanceof RemoteError) recordFailure(role, ep, e)
          throw e
        }
        raw = textOf(await call(role, ep, () => chat(ep, req, TIMEOUTS.vision)))
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(stripThinking(raw).replace(/^```(?:json)?\s*|\s*```$/g, ''))
      } catch {
        parsed = null
      }
      const frames = sent.flatMap(p => p.frame ?? [])
      const out = normaliseExtraction(parsed, frames, text)
      // A text-only read writes no imageText (spec §3): whatever a model says
      // the pictures show, it was shown none.
      return sent.length ? out : { ...out, imageText: null }
    },

    // The remote endpoint is a plain request/response JSON API — there is no
    // token channel to forward. Emitting the finished answer as a single delta
    // keeps one code path in the route and the client: a remote provider just
    // streams in one piece.
    async answerStream({ question, contextNotes, history = [], canShow, onToken }: AnswerStreamArgs): Promise<string> {
      const text = await this.answer({ question, contextNotes, history, canShow })
      if (text) onToken?.(text)
      return text
    },
  } satisfies Provider
}
