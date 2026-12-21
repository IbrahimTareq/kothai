// A PDF reader that never finishes: it writes its pid where the PDF path was
// given, so the test can check it was killed, then waits for ever.
import { writeFileSync } from 'node:fs'

writeFileSync(process.argv[2], String(process.pid))
setInterval(() => {}, 1_000)
