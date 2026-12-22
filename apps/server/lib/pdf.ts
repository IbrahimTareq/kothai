// Reads a saved PDF's text in a child process the server can kill.
//
// pdf.js runs on the main thread and does not stop when a timeout wins a race,
// so a hostile or merely huge PDF could hold the server's CPU or exhaust its
// memory. A worker's resourceLimits cap only the JS heap, hence a child.
// --max-old-space-size alone is not enough either: pdf.js decodes streams into
// ArrayBuffers off the heap, and a review's 760 KB file whose page inflates to
// 800 MB was read at 1.7 GB resident under a 256 MB heap cap. So the parent
// also watches the child's resident memory and kills it past rssMb.
import { execFile, fork } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export interface PdfText {
  title: string | null
  text: string
  pages: number
}

export const PDF_LIMITS = { heapMb: 256, rssMb: 512, deadlineMs: 60_000, pages: 2_000, chars: 1_000_000 }

type Reason = 'timeout' | 'memory' | 'password' | 'broken'

export class PdfUnreadable extends Error {
  reason: Reason
  constructor(reason: Reason) {
    super(`PDF unreadable: ${reason}`)
    this.reason = reason
  }
}

const reasons: unknown[] = ['timeout', 'memory', 'password', 'broken']
const POLL_MS = 100

// /proc first: the runtime image (node:24-bookworm-slim) has it but may lack ps.
// ps is only the fallback for development hosts without /proc.
async function residentMb(pid: number): Promise<number> {
  try {
    const status = await readFile(`/proc/${pid}/status`, 'utf8')
    return Number(/VmRSS:\s+(\d+)/.exec(status)?.[1]) / 1024
  } catch {
    const { stdout } = await promisify(execFile)('ps', ['-o', 'rss=', '-p', String(pid)])
    return Number(stdout.trim()) / 1024
  }
}

// The child's answer crosses a process boundary from code reading untrusted
// input: anything not shaped like one is a broken read.
function answer(m: unknown): PdfText | Reason {
  if (typeof m !== 'object' || m === null) return 'broken'
  const { ok, title, text, pages, reason } = m as Record<string, unknown>
  if (ok === false) return reasons.includes(reason) ? (reason as Reason) : 'broken'
  if (ok !== true || typeof text !== 'string' || typeof pages !== 'number') return 'broken'
  if (title !== null && typeof title !== 'string') return 'broken'
  return { title, text, pages }
}

// A broken PDF left no trace of why. The child sends pdf.js's message, which
// goes to the log only: the person is told the PDF could not be read. Cut
// short, since it comes from code reading untrusted input.
function logBroken(path: string, m: unknown) {
  const detail = typeof m === 'object' && m !== null ? (m as Record<string, unknown>).detail : undefined
  console.error(`[pdf] could not read ${path}: ${String(detail ?? 'an answer not shaped like one').slice(0, 300)}`)
}

// Reads the file at `path` in a child process. `child`, `limits` and
// `residentMb` exist for tests only.
export function readPdf(
  path: string,
  opts: { child?: string; limits?: Partial<typeof PDF_LIMITS>; residentMb?: (pid: number) => Promise<number> } = {},
): Promise<PdfText> {
  const readMb = opts.residentMb ?? residentMb
  const limits = { ...PDF_LIMITS, ...opts.limits }
  const { pages, chars } = limits
  const child = fork(
    opts.child ?? fileURLToPath(new URL('./pdf-child.ts', import.meta.url)),
    [path, JSON.stringify({ pages, chars })],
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
  // Outside Docker nothing reaps a reader whose server has exited: it would
  // read on, holding its memory, with no one to answer.
  const orphaned = () => child.kill('SIGKILL')
  process.once('exit', orphaned)
  return new Promise((resolve, reject) => {
    let killedFor: Reason | null = null
    const kill = (reason: Reason) => {
      killedFor ??= reason
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => kill('timeout'), limits.deadlineMs)
    // Fails closed: a review found that in the runtime image (no procps) a
    // /proc that cannot be read left every poll failing in silence and the
    // child uncapped. One failed read may be a child that has just exited;
    // two in a row while it still runs means the cap is off, so it dies.
    let reading = false
    let failures = 0
    const running = () => child.exitCode === null && child.signalCode === null
    const watchdog = setInterval(() => {
      if (reading) return
      reading = true
      readMb(child.pid ?? 0)
        .then(mb => {
          // NaN > rssMb is false: a reading of nothing would pass every check.
          if (Number.isNaN(mb)) throw new Error('memory read as NaN')
          failures = 0
          if (mb > limits.rssMb) kill('memory')
        })
        .catch((e: unknown) => {
          if (++failures < 2 || !running() || killedFor) return
          console.error(`[pdf] could not check the reader's memory, so it was stopped: ${e}`)
          kill('broken')
        })
        .finally(() => {
          reading = false
        })
    }, POLL_MS)
    const stop = () => {
      clearTimeout(timer)
      clearInterval(watchdog)
      process.off('exit', orphaned)
    }
    child.on('message', (m: unknown) => {
      const got = answer(m)
      if (got === 'broken') logBroken(path, m)
      if (typeof got === 'string') reject(new PdfUnreadable(got))
      else resolve(got)
    })
    child.on('error', () => {
      stop()
      child.kill('SIGKILL')
      reject(new PdfUnreadable('broken'))
    })
    child.on('exit', (code, signal) => {
      stop()
      // Reached only when no answer came: a settled promise ignores this.
      // V8 aborts on heap exhaustion: exit code 134, or SIGABRT as a signal.
      if (killedFor) reject(new PdfUnreadable(killedFor))
      else if (code === 134 || signal === 'SIGABRT') reject(new PdfUnreadable('memory'))
      else reject(new PdfUnreadable('broken'))
    })
  })
}
