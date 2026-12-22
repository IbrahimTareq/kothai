// The capped child: the limits on any process that reads untrusted input.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ChildFailed, runChild } from '../../../apps/server/lib/child.ts'

const dir = mkdtempSync(join(tmpdir(), 'kothai-child-'))
let n = 0
function pidFile() {
  const path = join(dir, `${++n}.pid`)
  writeFileSync(path, '')
  return path
}
const fixture = (name: string) => fileURLToPath(new URL(`../../fixtures/child-${name}.ts`, import.meta.url))
const limits = { heapMb: 256, rssMb: 512, deadlineMs: 60_000 }
// Waits up to 2 s for a process to be gone.
async function gone(pid: number) {
  for (let i = 0; i < 40; i++) {
    try {
      process.kill(pid, 0)
    } catch {
      return
    }
    await new Promise(r => setTimeout(r, 50))
  }
  assert.fail(`process ${pid} is still running`)
}
const failed = (reason: string) => (e: unknown) => e instanceof ChildFailed && e.reason === reason

test('a child that runs past its deadline is killed', async () => {
  const pids = pidFile()
  const start = Date.now()
  await assert.rejects(
    runChild(fixture('hang'), { args: [pids], limits: { ...limits, deadlineMs: 1_000 } }),
    failed('timeout'),
  )
  assert.ok(Date.now() - start < 3_000, 'soon after the deadline')
  // A child killed before it wrote its pid leaves 0, and kill(0) signals this
  // whole process group and succeeds: a false 'child left behind'.
  const pid = Number(readFileSync(pids, 'utf8'))
  assert.ok(pid > 0, 'the child started')
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'no child left')
})

// Outside Docker nothing reaps a child whose server has gone: it would read
// on, holding its memory, with no one to answer.
test('a child dies with the server that started it', async () => {
  const pids = pidFile()
  const server = [
    `import { runChild } from ${JSON.stringify(new URL('../../../apps/server/lib/child.ts', import.meta.url).href)}`,
    `import { readFileSync } from 'node:fs'`,
    `const limits = ${JSON.stringify(limits)}`,
    `runChild(${JSON.stringify(fixture('hang'))}, { args: [${JSON.stringify(pids)}], limits }).catch(() => {})`,
    `setInterval(() => { if (readFileSync(${JSON.stringify(pids)}, 'utf8')) process.exit(0) }, 20)`,
  ].join('\n')
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', server])
  const pid = Number(readFileSync(pids, 'utf8'))
  assert.ok(pid > 0, 'the child started')
  try {
    await gone(pid)
  } finally {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
})

test('a child that runs out of heap dies alone', async () => {
  await assert.rejects(runChild(fixture('hog'), { limits: { ...limits, heapMb: 32 } }), failed('memory'))
  assert.equal(await runChild(fixture('hog'), { limits }), 16, 'and this process still answers')
})

// Memory off the heap escapes --max-old-space-size: a review's PDF read at
// 1.7 GB resident under a 256 MB heap cap. The parent watches resident memory.
test('a child whose resident memory outgrows its cap is killed', async () => {
  await assert.rejects(
    runChild(fixture('hang'), { args: [pidFile()], limits, residentMb: async () => limits.rssMb + 1 }),
    failed('memory'),
  )
})

// The runtime image has no ps; a /proc that cannot be read left the cap off
// in silence. A child whose memory cannot be checked is stopped.
test('a child whose memory cannot be checked is stopped, not left uncapped', async t => {
  t.mock.method(console, 'error', () => {})
  const unread = [async () => Number.NaN, async () => Promise.reject(new Error('no /proc'))]
  for (const residentMb of unread) {
    const start = Date.now()
    await assert.rejects(
      runChild(fixture('hang'), { args: [pidFile()], limits: { ...limits, deadlineMs: 10_000 }, residentMb }),
      failed('broken'),
    )
    assert.ok(Date.now() - start < 3_000, 'long before the deadline')
  }
})

// Memory polls answer slower than they are asked under load; overlapping ones
// once piled up. One poll is in flight at a time.
test('a slow memory check is never asked again before it answers', async () => {
  let inFlight = 0
  let most = 0
  const residentMb = async () => {
    most = Math.max(most, ++inFlight)
    await new Promise(r => setTimeout(r, 350))
    inFlight--
    return 1
  }
  await assert.rejects(
    runChild(fixture('hang'), { args: [pidFile()], limits: { ...limits, deadlineMs: 1_000 }, residentMb }),
    failed('timeout'),
  )
  assert.equal(most, 1)
})

// A child that answered and then sent 20 MB messages had the parent parse
// each until the deadline: +252 MB resident and 251 ms of lag in 5 s.
test('a child is stopped once it has answered', async () => {
  const pid = (await runChild(fixture('flood'), { limits })) as number
  assert.ok(pid > 0, 'the child answered')
  await gone(pid)
})

// One exit hook per child: twelve at once passed Node's limit of ten
// listeners and warned of a leak.
test('children running at once share one exit hook', async () => {
  const before = process.listenerCount('exit')
  const running = Array.from({ length: 12 }, () =>
    assert.rejects(
      runChild(fixture('hang'), { args: [pidFile()], limits: { ...limits, deadlineMs: 1_000 } }),
      failed('timeout'),
    ),
  )
  assert.ok(process.listenerCount('exit') - before <= 1, `${process.listenerCount('exit') - before} exit listeners`)
  await Promise.all(running)
})

test('the input is sent to the child', async () => {
  const echo = join(dir, 'echo.ts')
  writeFileSync(echo, `process.once('message', m => process.send?.(m, () => process.exit(0)))\n`)
  const html = 'x'.repeat(5_000_000)
  assert.deepEqual(await runChild(echo, { input: { html }, limits }), { html })
})

test('the child never sees the server’s environment', async () => {
  process.env.KOTHAI_TEST_SECRET = 'hunter2'
  try {
    const keys = (await runChild(fixture('env'), { limits })) as string[]
    // macOS adds __CF_USER_TEXT_ENCODING to every process it starts.
    assert.deepEqual(
      keys.filter(k => k !== '__CF_USER_TEXT_ENCODING'),
      ['PATH'],
    )
  } finally {
    delete process.env.KOTHAI_TEST_SECRET
  }
})

test('a child that exits without answering is broken', async () => {
  const quiet = join(dir, 'quiet.ts')
  writeFileSync(quiet, 'process.exit(0)\n')
  await assert.rejects(runChild(quiet, { limits }), failed('broken'))
})
