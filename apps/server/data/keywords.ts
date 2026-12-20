// Keyword retrieval for Ask: which items share the most of a question's words.
// Scans the text of every item, so it is a stopgap: piece 3 of Phase 1 replaces
// it with the word index, and brings back meaning beside it.

// How many items Ask puts in front of the answer model. ai/prompts.ts shrinks
// each one's share as this grows, so raising it trims rather than overflows.
const TOP_K = 10

// English function words, stripped from a query before scoring.
//
// Scoring is "fraction of query terms present", which treats every term as
// equally informative — so "what did I save about the 1974 Ethiopian
// revolution?" matched 70% of the library on the word "the". So an
// unanswerable question always came back with a full page of
// confident-looking noise.
//
// A list rather than a full IDF model because BM25-quality scoring was
// deliberately parked. It is paired with the frequency cutoff below, which
// catches whatever the list misses — including in languages this list says
// nothing about, and the library is not all English.
const STOPWORDS = new Set([
  'about',
  'after',
  'all',
  'also',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'but',
  'by',
  'can',
  'did',
  'do',
  'does',
  'find',
  'for',
  'from',
  'get',
  'had',
  'has',
  'have',
  'how',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'me',
  'my',
  'not',
  'of',
  'on',
  'or',
  'our',
  'out',
  'over',
  'save',
  'saved',
  'show',
  'so',
  'some',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'to',
  'up',
  'us',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
])

// A term present in more than this share of the library carries no
// information about which note the asker wants, whatever language it is in.
// Measured on the live library: "the" 71%, "and" 79%, while every genuinely
// discriminating term sat below 1%. There is a lot of room between those, so
// the exact cutoff is not delicate.
const MAX_TERM_SHARE = 0.25

// ...but a share is meaningless on a handful of notes, where one match is
// already 25% of everything. Below this the cutoff is skipped entirely and
// the stopword list does the work on its own.
const MIN_LIBRARY_FOR_SHARE = 20

// A term matches at a WORD START, not anywhere in the string. Plain
// `includes` finds "derg" inside "underground" and "der" inside "wonderful",
// which is how an out-of-library question kept finding matches for its rarest
// and most discriminating words — the worst possible place for a false
// positive. Anchoring only the start keeps the stem and plural matches that
// make this retriever useful ("controller" still finds "controllers",
// "entangle" still finds "entangled"); anchoring the end too would lose them.
//
// Terms come from a \W+ split, so they are [A-Za-z0-9_] only and cannot carry
// a regex metacharacter — no escaping needed.
function termMatcher(term: string): RegExp {
  return new RegExp(`\\b${term}`)
}

// Pure: query → the terms worth scoring against `haystacks`, each paired with
// its matcher. Exported for tests. Falls back to the unfiltered terms when
// filtering removes everything, so a query made entirely of common words
// still returns its best-effort matches rather than nothing at all.
export function queryTerms(query: string, haystacks: string[] = []): string[] {
  const raw = [
    ...new Set(
      (query || '')
        .toLowerCase()
        .split(/\W+/)
        .filter(t => t.length > 1),
    ),
  ]
  // Stopwords are dropped unconditionally, with no fallback: a query made
  // entirely of them ("what did I save about the...") is asking about
  // nothing, and best-effort noise is a worse answer than no answer.
  const content = raw.filter(t => !STOPWORDS.has(t))
  if (!content.length || haystacks.length < MIN_LIBRARY_FOR_SHARE) return content

  const cap = haystacks.length * MAX_TERM_SHARE
  const kept = content.filter(t => {
    const re = termMatcher(t)
    let seen = 0
    for (const hay of haystacks) if (re.test(hay) && ++seen > cap) return false
    return true
  })
  // The frequency cutoff DOES fall back: unlike a stopword, a term that is
  // merely common in this particular library is still what was asked about,
  // and dropping every term of a query about the library's dominant subject
  // would make it unanswerable.
  return kept.length ? kept : content
}

// `docs` come newest first, and a tie keeps that order.
export function keywordSearch(
  query: string,
  docs: { id: string; text: string }[],
  k = TOP_K,
): { id: string; score: number }[] {
  const haystacks = docs.map(d => d.text.toLowerCase())
  const terms = queryTerms(query, haystacks)
  if (!terms.length) return []
  const matchers = terms.map(termMatcher)
  return (
    docs
      .map((d, i) => ({ id: d.id, score: matchers.filter(re => re.test(haystacks[i])).length / terms.length }))
      // One term out of five matching is not evidence: it is the coincidence any
      // sufficiently long query is guaranteed to produce somewhere in a library
      // this size, and it would be the ENTIRE context the answer model sees. So a
      // long query has to hit at least two of its terms.
      //
      // Short queries keep the single-hit bar, because for them a conjunction is
      // a completely different (and far stricter) question: "skincare routine"
      // asked for two hits means an item must contain BOTH words, which is a
      // phrase search nobody asked for. The ratio below lands on 1 up to three
      // terms and 2 beyond, which is where the two failure modes trade off.
      .filter(s => s.score > 0 && s.score * terms.length >= Math.min(2, Math.ceil(terms.length / 3)))
      .sort((a, b) => b.score - a.score)
      .slice(0, k)
  )
}
