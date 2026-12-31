// Whose mark stands beside a model's name (components/icons.tsx). Its maker's,
// where the name says: OpenRouter's `anthropic/claude-…` is Claude, and gpt-oss on
// an Ollama is OpenAI's. Otherwise the service it runs on, by its catalogue id.
const MAKERS: [string, RegExp][] = [
  ['claude', /(^|\/)claude/i],
  ['openai', /(^|\/)(gpt|o\d|text-embedding-(3|ada)|whisper)/i],
  ['gemini', /(^|\/)gemini/i],
]

export function modelMark(model: string, providerId: string | null): string {
  return MAKERS.find(([, named]) => named.test(model))?.[0] ?? providerId ?? 'web'
}
