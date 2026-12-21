// Reads a saved PDF's text in a child process the server can kill.
//
// pdf.js runs on the main thread and does not stop when a timeout wins a race,
// so a hostile or merely huge PDF could hold the server's CPU or exhaust its
// heap. A worker's resourceLimits cap only the JS heap, not what pdf.js
// allocates outside it; a child with --max-old-space-size dies alone instead.
import { fork } from 'node:child_process'

export interface PdfText {
  title: string | null
  text: string
  pages: number
}

export const PDF_LIMITS = { heapMb: 256, deadlineMs: 60_000, pages: 2_000, chars: 1_000_000, maxImageSize: 16_777_216 }

type Reason = 'timeout' | 'memory' | 'password' | 'broken'

export class PdfUnreadable extends Error {
  reason: Reason
  constructor(reason: Reason) {
    super(`PDF unreadable: ${reason}`)
    this.reason = reason
  }
}

type Answer = ({ ok: true } & PdfText) | { ok: false; reason: Reason }

// Reads the file at `path` in a child process. `child` and `limits` exist for tests only.
export function readPdf(
  path: string,
  opts: { child?: string; limits?: Partial<typeof PDF_LIMITS> } = {},
): Promise<PdfText> {
  const limits = { ...PDF_LIMITS, ...opts.limits }
  const { pages, chars, maxImageSize } = limits
  const child = fork(
    opts.child ?? new URL('./pdf-child.ts', import.meta.url).pathname,
    [path, JSON.stringify({ pages, chars, maxImageSize })],
    {
      execArgv: [`--max-old-space-size=${limits.heapMb}`],
      serialization: 'json',
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      // Only PATH: the server's environment holds its secrets, and a PDF is
      // untrusted input to the code reading it.
      env: { PATH: process.env.PATH },
    },
  )
  // Drained so a chatty child never blocks on a full pipe.
  child.stderr?.resume()
  return new Promise((resolve, reject) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, limits.deadlineMs)
    child.on('message', (m: Answer) => {
      if (m.ok) resolve({ title: m.title, text: m.text, pages: m.pages })
      else reject(new PdfUnreadable(m.reason))
    })
    child.on('error', () => reject(new PdfUnreadable('broken')))
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      // Reached only when no answer came: a settled promise ignores this.
      // V8 aborts on heap exhaustion: exit code 134, or SIGABRT as a signal.
      if (timedOut) reject(new PdfUnreadable('timeout'))
      else if (code === 134 || signal === 'SIGABRT') reject(new PdfUnreadable('memory'))
      else reject(new PdfUnreadable('broken'))
    })
  })
}
