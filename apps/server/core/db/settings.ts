// A user's settings: the model name for each AI role, whether first run is
// done, and whether the daily backup is on. The provider's address and key are
// not here but in data/credentials.ts, outside the database and its backups.
import { ROLES } from '../../ai/roles.ts'
import type { Role } from '../../ai/roles.ts'
import { db, transaction } from './open.ts'

export interface SettingsPatch {
  models?: Partial<Record<Role, string>> // '' switches a role off
  configured?: boolean
  backups?: boolean
}

const row = (userId: string) => db().prepare('SELECT * FROM settings WHERE user_id = ?').get(userId)

export function get(userId: string): Record<Role, string> {
  const r = row(userId)
  return { llm: String(r?.llm ?? ''), embed: String(r?.embed ?? ''), vision: String(r?.vision ?? '') }
}

export const isConfigured = (userId: string): boolean => row(userId)?.configured === 1
// On for an install that has never saved a setting.
export const backupsOn = (userId: string): boolean => row(userId)?.backups !== 0

export function save(userId: string, { models = {}, configured, backups }: SettingsPatch): void {
  transaction(() => {
    db().prepare('INSERT OR IGNORE INTO settings (user_id) VALUES (?)').run(userId)
    const set = (column: Role | 'configured' | 'backups', value: string | number) =>
      db().prepare(`UPDATE settings SET ${column} = ? WHERE user_id = ?`).run(value, userId)
    for (const role of ROLES) if (models[role] !== undefined) set(role, models[role])
    if (configured !== undefined) set('configured', Number(configured))
    if (backups !== undefined) set('backups', Number(backups))
  })
}

// The library came from an install whose AI ran on the device, which has since
// been removed (move.ts). Without saying so, that install would just go quiet.
export const wasOnDevice = (): boolean =>
  db().prepare("SELECT 1 FROM meta WHERE key = 'was_on_device'").get() !== undefined
