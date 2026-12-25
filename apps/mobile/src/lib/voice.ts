// The parts of voice (useVoice.ts) that need no phone.

/** What was said, after what was there. */
export const added = (before: string, words: string) => (before.trim() ? `${before.trimEnd()} ${words}` : words)

/** The phones' own scale runs from -2 to 10, and under 0 nobody hears it. */
export const loudness = (value: number) => Math.min(1, Math.max(0, value / 8))

/** The phone's language, as the recogniser names it. */
export function phoneLanguage(): string {
  const said = Intl.DateTimeFormat().resolvedOptions().locale
  return /^[a-z]{2,3}-[A-Z]{2}$/.test(said) ? said : 'en-US'
}

export const HEARD_NOTHING = ['aborted', 'no-speech', 'speech-timeout']

export const whyNot = (error: string) =>
  error === 'not-allowed'
    ? "Allow the microphone for Kothai in your phone's settings"
    : error === 'language-not-supported'
      ? "This phone can't write down your language yet"
      : error === 'network'
        ? "Couldn't reach the speech service"
        : "Couldn't listen. Try again"
