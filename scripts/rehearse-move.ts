// Moves a COPY of a library and prints what happened, before the real one is
// trusted to it.
//
//   cp -R data /somewhere/copy && node scripts/rehearse-move.ts /somewhere/copy
import { existsSync } from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from '../apps/server/config.ts'
import { moveLibrary } from '../apps/server/core/db/move.ts'

const dir = process.argv[2] && path.resolve(process.argv[2])
if (!dir || !existsSync(path.join(dir, 'kothai.db'))) {
  console.error('Give the folder of a copied library: one holding kothai.db and uploads/.')
  process.exit(1)
}
if (dir === path.resolve(DATA_DIR)) {
  console.error('That is the live library. Copy it first and give the copy.')
  process.exit(1)
}
const started = performance.now()
const report = moveLibrary(path.join(dir, 'kothai.db'), path.join(dir, 'library.db'), path.join(dir, 'uploads'))
console.log(JSON.stringify(report, null, 2))
console.log(`Moved in ${Math.round(performance.now() - started)} ms. Every check passed.`)
