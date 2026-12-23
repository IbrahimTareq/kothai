// What a model is asked for a text's key points, and what its answer is read
// as. Pure, beside the provider that sends it.
import { stripThinking } from './normalise.ts'

export const KEY_POINTS_PROMPT = `Write the key points of the text you are given.
3 to 5 short points, each one sentence: the claims or facts someone would want to know without reading it.
Write them in the text's own language. No introduction and no closing remark. One point per line.`

// A bullet or a number only when a space follows it: "1.5 million" is a point.
const MARK = /^\s*(?:[-*•–]|\d+[.)])(?:\s+|$)/

// Fewer than 3 is a refusal, an "I cannot" or one long paragraph, not key points.
export function parsePoints(raw: string): string[] {
  const lines = stripThinking(raw)
    .split('\n')
    .map(l => l.replace(MARK, '').trim())
    .filter(Boolean)
  return lines.length < 3 ? [] : lines.slice(0, 5)
}
