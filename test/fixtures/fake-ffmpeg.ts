// A stand-in for ffmpeg: `<mode> <log file> <ffmpeg args…>`. The mode travels
// as an argument because the runner passes on nothing but PATH.
import { writeFileSync } from 'node:fs'

const [mode = '', log = '', ...args] = process.argv.slice(2)
writeFileSync(log, JSON.stringify({ args, env: Object.keys(process.env), pid: process.pid }))

// `ok` writes as many frames as -frames:v allows, `few:<n>` only n of them: a
// video shorter than it said it was.
const count = mode === 'ok' ? Number(args[args.indexOf('-frames:v') + 1]) : Number(mode.split(':')[1] ?? 0)
const pattern = args.at(-1) ?? ''
for (let i = 1; i <= count; i++) writeFileSync(pattern.replace('%02d', String(i).padStart(2, '0')), '')
if (mode === 'sleep') setTimeout(() => {}, 10_000)
