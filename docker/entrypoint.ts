// Container entrypoint. Starts as root so it can repair the ownership of
// bind-mounted volumes (every install before this ran as root, so an existing
// data/ is root-owned), then drops to uid 1000 and hands off to
// the normal server entry. Outside Docker nothing uses this file — `npm start`
// still runs apps/server/index.ts directly.
//
// Deliberately uses Node's own chown/setuid instead of `chown`/`gosu`/`setpriv`
// so the image needs no extra apt packages and makes no assumption about which
// binaries the slim base ships.
import { mkdirSync, statSync, chownSync, lchownSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from '../apps/server/config.ts'

const APP_UID = 1000 // the `node` user, already present in node:24-bookworm-slim
const APP_GID = 1000

// Only root can chown or drop privileges. Anyone else must skip both silently.
// `undefined` is the no-uid case (non-POSIX, where process.getuid does not
// exist) and answers the same as any non-root uid: do neither.
export function plan(uid: number | undefined) {
  const isRoot = uid === 0
  return { chown: isRoot, drop: isRoot }
}

function chownTree(target: string, uid: number, gid: number) {
  chownSync(target, uid, gid)
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const child = path.join(target, entry.name)
    // entry.isDirectory() is false for symlinks-to-dirs — intentional, avoids following links out of the volume
    if (entry.isDirectory()) chownTree(child, uid, gid)
    else lchownSync(child, uid, gid)
  }
}

function ensureOwned(dir: string) {
  mkdirSync(dir, { recursive: true })
  if (statSync(dir).uid === APP_UID) return // already correct — the common case
  console.log(`  repairing ownership of ${dir}…`)
  chownTree(dir, APP_UID, APP_GID)
}

// @types/node declares these optional because Windows has none of them, so the
// calls need `?.` to typecheck. It cannot be the silent no-op it looks like —
// leaving the container running as root is the one failure this file exists to
// prevent: this runs only when getuid() answered 0, and a process with no getuid
// has no uid to be 0.
export function dropRoot(proc: Pick<NodeJS.Process, 'setgroups' | 'setgid' | 'setuid'>) {
  // setgid leaves the extra groups, so without this the server kept group 0.
  // First, because only root may do it.
  proc.setgroups?.([APP_GID])
  proc.setgid?.(APP_GID)
  proc.setuid?.(APP_UID)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // Railway injects RAILWAY_ENVIRONMENT but not RAILWAY_VOLUME_MOUNT_PATH
  // when no volume is attached. Warn loudly — without a volume the SQLite
  // database is lost on every deploy.
  if (process.env.RAILWAY_ENVIRONMENT && !process.env.RAILWAY_VOLUME_MOUNT_PATH) {
    console.warn('\n  ⚠️  No Railway volume detected. Your data will be lost on redeploy!')
    console.warn('     Attach a volume at /app/data in the Railway dashboard.\n')
  }

  const { chown, drop } = plan(process.getuid?.())
  if (chown) ensureOwned(DATA_DIR)
  if (drop) dropRoot(process)
  await import('../apps/server/index.ts')
}
