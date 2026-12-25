// Which endpoint serves each role, whether it is open, and what a call's outcome
// does to the breakers. Every request the provider makes goes through here.
//
// Split from remote.ts, which had reached its line budget: that file says what
// each call asks and reads back, this one whether it may be made at all.
import { FeatureDisabledError, ROLES } from '../roles.ts'
import type { Role } from '../roles.ts'
import { Circuit } from '../circuit.ts'
import { createEndpoint } from './remote-endpoint.ts'
import type { Endpoint, RemoteEndpoint } from './remote-endpoint.ts'
import { postJson, RemoteError } from './remote-http.ts'

// Everything below the transport arrives as `unknown`: postJson hands back
// whatever the endpoint sent, which is the reason this guard exists
// at all. Local rather than shared: apps/server/lib/ is the security floor and a
// guard added there needs a test that fails without it (CLAUDE.md).
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

// `modelFor` is asked afresh each time: settings change the names while the
// gate, and what its breakers have seen, stay.
export function createGate(endpoints: Record<Role, RemoteEndpoint>, modelFor: (role: Role) => string) {
  // One breaker, catalogue and probe per distinct URL and key, shared by the
  // roles that name it. A role with no URL has no endpoint and is off.
  const byIdentity = new Map<string, Endpoint>()
  const endpointOf: Partial<Record<Role, Endpoint>> = {}
  for (const role of ROLES) {
    const { baseUrl, apiKey } = endpoints[role]
    if (!baseUrl) continue
    const id = `${baseUrl}\n${apiKey ?? ''}`
    const ep = byIdentity.get(id) ?? createEndpoint(endpoints[role])
    byIdentity.set(id, ep)
    endpointOf[role] = ep
  }
  const distinct = () => [...byIdentity.values()]
  const breaker = () => new Circuit({ threshold: 5, cooldownMs: 60_000 })
  // A second breaker per role, for failures that belong to ONE role's model
  // rather than to the endpoint. With only the shared breaker, a Railway
  // install whose vision role named a text-only model got a 400 on every
  // thumbnail, and that 400 opened the circuit for classify and embed too — so
  // nothing was ever tagged or embedded. Outages, bad keys and rate limits are
  // still the endpoint's, and still stop every role ON that endpoint. Now that
  // a role can have an endpoint of its own, these and the per-endpoint breakers
  // together are also what keep one bad endpoint from stopping the roles that
  // are not on it.
  const roleCircuits: Record<Role, Circuit> = { llm: breaker(), embed: breaker(), vision: breaker(), speech: breaker() }

  // Returns the role's endpoint, so every caller past this point holds one
  // rather than re-proving the role has it.
  function guard(role: Role): Endpoint {
    const ep = endpointOf[role]
    if (!ep)
      throw new FeatureDisabledError(role, {
        code: `${role}_off`,
        // The role's own variable: the shared one is what an embedding role borrowing Claude's could not use.
        message: `No ${role} endpoint — connect one in Settings, or set KOTHAI_AI_${role === 'llm' ? '' : `${role.toUpperCase()}_`}BASE_URL.`,
      })
    if (!modelFor(role))
      throw new FeatureDisabledError(role, {
        code: `${role}_off`,
        message: `No ${role} model name configured — set one in Settings.`,
      })
    if (!ep.circuit.allow()) {
      throw new FeatureDisabledError(role, {
        code: 'circuit_open',
        message: `Inference endpoint is unavailable: ${ep.circuit.reason}`,
      })
    }
    if (!roleCircuits[role].allow()) {
      throw new FeatureDisabledError(role, {
        code: 'circuit_open',
        message: `The ${role} model was rejected: ${roleCircuits[role].reason}`,
      })
    }
    return ep
  }

  let embedWorked = false // has the embed model returned a vector? See recordFailure
  // A different embed model has not returned one yet.
  const forgetEmbed = () => {
    embedWorked = false
  }
  function recordSuccess(role: Role, ep: Endpoint) {
    if (role === 'embed') embedWorked = true
    ep.recordSuccess()
    roleCircuits[role].recordSuccess()
  }

  // 400 and 404 are answers about the request and the model named in it — a
  // model that cannot take images, an id the endpoint does not serve. Anything
  // else says the endpoint itself is down or refusing us.
  //
  // Once the embed model has returned a vector, an embed 400 is about that one
  // input and is not recorded: opening on it failed every note after a refused
  // one in a library re-embed, and counting it still stalled the sweep at five
  // refused notes in a row, every boot. Before that, it may be a model that
  // cannot embed at all, so it counts towards the threshold.
  function recordFailure(role: Role, ep: Endpoint, e: RemoteError) {
    const embedRefusal = role === 'embed' && e.code === 'bad_request'
    if (embedRefusal && embedWorked) return
    const breaker = e.code === 'bad_request' || e.code === 'model_not_found' ? roleCircuits[role] : ep.circuit
    const transient = e.transient || embedRefusal
    breaker.recordFailure({ transient, message: e.message, retryAfterMs: e.retryAfterMs })
  }

  // Every network call funnels through here so success/failure bookkeeping
  // for the circuit happens in exactly one place.
  async function call<T>(role: Role, ep: Endpoint, fn: () => Promise<T>): Promise<T> {
    try {
      const out = await fn()
      recordSuccess(role, ep)
      return out
    } catch (e) {
      if (e instanceof RemoteError) recordFailure(role, ep, e)
      throw e
    }
  }

  // As little reasoning as the model allows — see remote-http.ts's withLeastReasoning.
  const asking = (system: string, user: string) => ({
    model: modelFor('llm'),
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    reasoning_effort: 'none',
  })
  const chat = (ep: Endpoint, body: unknown, timeoutMs: number, retries?: number) =>
    postJson(ep.baseUrl, '/chat/completions', body, {
      apiKey: ep.apiKey,
      timeoutMs,
      ...(retries === undefined ? {} : { retries }),
    })
  // Same posture as remote-endpoint.ts's modelIds: a choice, message or
  // content that is not the shape the OpenAI wire format promises reads as no
  // text at all.
  const textOf = (r: unknown): string => {
    const choices = isRecord(r) ? r.choices : null
    const first: unknown = Array.isArray(choices) ? choices[0] : null
    const message = isRecord(first) ? first.message : null
    const content = isRecord(message) ? message.content : null
    return (typeof content === 'string' ? content : '').trim()
  }

  return {
    endpointOf,
    distinct,
    roleCircuits,
    guard,
    recordSuccess,
    recordFailure,
    forgetEmbed,
    call,
    asking,
    chat,
    textOf,
  }
}
