// Single source of truth for tag handling. Pure — no store/model dependency —
// so generation (the model), collection matching, and manual edits all canonicalize
// tags the exact same way. Conservative normalization only: no singularization,
// no synonym maps (deferred). Two spellings of one tag
// are matched by twinKey.

// Canonicalize one tag: lowercase, trim, collapse internal whitespace runs to a
// single hyphen, collapse repeated hyphens, strip stray leading/trailing ones.
// Returns '' for empty/junk input.
export function normalizeTag(tag: unknown): string {
  return String(tag == null ? '' : tag)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// The same for two spellings of one tag: "3d-printing" and "3dprinting". Not for
// handles: @a_b and @ab are two people.
export function twinKey(tag: string): string {
  const t = normalizeTag(tag)
  return t.startsWith('@') ? t : t.replace(/[-_]/g, '') || t
}

// Normalize a list: drop empties, dedup preserving first-seen order, cap to max.
export function normalizeTags(tags: unknown, { max }: { max?: number } = {}): string[] {
  const out: string[] = []
  const seen = new Set()
  for (const t of Array.isArray(tags) ? tags : []) {
    const n = normalizeTag(t)
    if (!n || seen.has(n)) continue
    seen.add(n)
    out.push(n)
  }
  return max ? out.slice(0, max) : out
}

// Pull #hashtag tokens out of free text (an Instagram caption, say) as
// candidate tags. The creator already labeled these — classify() gets a
// head start reusing them directly instead of having to notice and
// re-extract them from unstructured prose. Deliberately not auto-applied as
// real tags: the caller still runs these through the LLM (and its junk-tag
// filter) same as any other candidate, since a hashtag can just as easily be
// engagement/platform noise (#fyp, #viral) as a real topic. Unicode-aware so
// non-Latin hashtags (Arabic, Indonesian, ...) aren't silently dropped.
export function extractHashtags(text: unknown): string[] {
  const out: string[] = []
  const seen = new Set()
  for (const m of String(text || '').matchAll(/#([\p{L}\p{N}_]+)/gu)) {
    const t = normalizeTag(m[1])
    if (t && !seen.has(t)) {
      seen.add(t)
      out.push(t)
    }
  }
  return out
}

// Prepend a note's source account as a literal `@handle` tag. Deterministic —
// bypasses the LLM, the junk-tag filter, and matching to existing tags
// entirely, since a handle is an identity, not a concept to
// judge as junk or snap to a semantic neighbor. No-op if there's no account
// or the tag is already present (idempotent across repeated labelling).
export function withAccountTag(tagList: string[], account: string | null | undefined): string[] {
  if (!account) return tagList
  const t = normalizeTag(`@${account}`)
  if (!t || tagList.includes(t)) return tagList
  return [t, ...tagList]
}
