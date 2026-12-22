// A child that never finishes: it writes its pid to the path it was given, so
// the test can check it was killed, then waits for ever.
import { writeFileSync } from 'node:fs'

writeFileSync(process.argv[2], String(process.pid))
setInterval(() => {}, 1_000)
