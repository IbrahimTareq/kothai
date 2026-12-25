// A stand-in for yt-dlp: `<mode> <log file> <yt-dlp args…>`. The mode travels
// as an argument because the runner passes on nothing but PATH and TMPDIR.
import { spawn } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [mode = '', log = '', ...args] = process.argv.slice(2)
const tmp = process.env.TMPDIR ?? ''
// As yt-dlp's one-file build does: the real program runs as a child, out of a
// folder unpacked into TMPDIR.
const child = mode === 'fork' ? spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10_000)']).pid : null
if (tmp) writeFileSync(join(tmp, 'unpacked'), '')
writeFileSync(log, JSON.stringify({ args, env: Object.keys(process.env), pid: process.pid, child, tmp }))

if (mode === 'ok') console.log('{"id":"x"}')
else if (mode === 'sleep' || mode === 'fork') setTimeout(() => {}, 10_000)
else if (mode === 'huge') process.stdout.write('x'.repeat(6_000_000))
else if (mode === 'garbage') console.log('not json')
// As a download does: a file of that many bytes where `-o` says.
else if (mode.startsWith('write:'))
  writeFileSync(args[args.indexOf('-o') + 1].replace('%(ext)s', 'mp4'), Buffer.alloc(Number(mode.slice(6))))
// A download that announces no size: written on and on, never finished.
else if (mode === 'flood') {
  const part = args[args.indexOf('-o') + 1].replace('%(ext)s', 'mp4.part')
  setInterval(() => appendFileSync(part, Buffer.alloc(256_000)), 20)
}
// yt-dlp refusing an announced size: it says so, writes nothing and exits 0.
else if (mode === 'announced-too-big')
  console.log('[download] File is larger than max-filesize (2000 bytes > 1000 bytes). Aborting.')
// --match-filters refusing a live stream: the same, in other words.
else if (mode === 'live') console.log('[download] x does not pass filter (!is_live), skipping ..')
else if (mode.startsWith('err:')) {
  console.error(mode.slice(4))
  process.exitCode = 1
}
