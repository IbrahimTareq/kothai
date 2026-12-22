// Runs code that reads untrusted input in a child process the server can kill.
//
// Parsing runs on the main thread and does not stop when a timeout wins a
// race, so a hostile or merely huge input could hold the server's CPU or
// exhaust its memory. A worker's resourceLimits cap only the JS heap, hence a
// child. --max-old-space-size alone is not enough either: pdf.js decodes
// streams into ArrayBuffers off the heap, and a review's 760 KB file whose
// page inflates to 800 MB was read at 1.7 GB resident under a 256 MB heap cap.
// So the parent also watches the child's resident memory and kills it past
// rssMb.
import { type ChildProcess, execFile, fork, type Serializable } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { promisify } from 'node:util'

type Reason = 'timeout' | 'memory' | 'broken'

export class ChildFailed extends Error {
  reason: Reason
  constructor(reason: Reason) {
    super(`child failed: ${reason}`)
    this.reason = reason
  }
}

const POLL_MS = 100

// Outside Docker nothing reaps a child whose server has exited: it would read
// on, holding its memory, with no one to answer. One hook for them all: one
// per child passed Node's limit of ten listeners with twelve running.
const live = new Set<ChildProcess>()
process.on('exit', () => {
  for (const child of live) child.kill('SIGKILL')
})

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

// Forks `script` with `args`, sends it `input` if given, and resolves with the
// first message it answers — unchecked: it comes from code reading untrusted
// input, so the caller checks its shape. Rejects with ChildFailed when the
// child is killed or exits without answering. `residentMb` exists for tests.
export function runChild(
  script: string,
  opts: {
    args?: string[]
    input?: Serializable
    limits: { heapMb: number; rssMb: number; deadlineMs: number }
    residentMb?: (pid: number) => Promise<number>
  },
): Promise<unknown> {
  const readMb = opts.residentMb ?? residentMb
  const { limits } = opts
  const child = fork(script, opts.args ?? [], {
    execArgv: [`--max-old-space-size=${limits.heapMb}`],
    serialization: 'json',
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    // Only PATH: the server's environment holds its secrets, and the input is
    // untrusted to the code reading it.
    env: { PATH: process.env.PATH },
  })
  // Drained so a chatty child never blocks on a full pipe.
  child.stderr?.resume()
  live.add(child)
  // Over IPC, not argv: a saved page's HTML can be 5 MB.
  if (opts.input !== undefined) child.send(opts.input)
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
          console.error(`[child] could not check ${basename(script)}'s memory, so it was stopped: ${e}`)
          kill('broken')
        })
        .finally(() => {
          reading = false
        })
    }, POLL_MS)
    const stop = () => {
      clearTimeout(timer)
      clearInterval(watchdog)
      live.delete(child)
    }
    // Killed once it answers: a child that answered and then sent 20 MB
    // messages had this process parse each until the deadline, +252 MB
    // resident and 251 ms of lag in 5 s.
    child.once('message', (m: unknown) => {
      stop()
      child.kill('SIGKILL')
      resolve(m)
    })
    child.on('error', () => {
      stop()
      child.kill('SIGKILL')
      reject(new ChildFailed('broken'))
    })
    child.on('exit', (code, signal) => {
      stop()
      // Reached only when no answer came: a settled promise ignores this.
      // V8 aborts on heap exhaustion: exit code 134, or SIGABRT as a signal.
      if (killedFor) reject(new ChildFailed(killedFor))
      else if (code === 134 || signal === 'SIGABRT') reject(new ChildFailed('memory'))
      else reject(new ChildFailed('broken'))
    })
  })
}
