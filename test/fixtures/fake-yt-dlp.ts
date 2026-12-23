// A stand-in for yt-dlp: `<mode> <log file> <yt-dlp args…>`. The mode travels
// as an argument because the runner passes on nothing but PATH.
import { writeFileSync } from 'node:fs'

const [mode = '', log = '', ...args] = process.argv.slice(2)
writeFileSync(log, JSON.stringify({ args, env: Object.keys(process.env), pid: process.pid }))

if (mode === 'ok') console.log('{"id":"x"}')
else if (mode === 'sleep') setTimeout(() => {}, 10_000)
else if (mode === 'huge') process.stdout.write('x'.repeat(6_000_000))
else if (mode === 'garbage') console.log('not json')
else if (mode.startsWith('err:')) {
  console.error(mode.slice(4))
  process.exitCode = 1
}
