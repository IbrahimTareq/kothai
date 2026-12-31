// A user's settings: the model name for each AI role, whether first run is
// done, the automatic backup and its schedule, and the cut-off for meaning. The
// provider's address and key are not here but in data/credentials.ts, outside
// the database and its backups.
import type { BackupSchedule } from '@kothai/api'
import { endpointAt } from '../../ai/endpoints.ts'
import type { RoleEndpoint } from '../../ai/endpoint-config.ts'
import { ROLES } from '../../ai/roles.ts'
import type { Role } from '../../ai/roles.ts'
import { db, transaction } from './open.ts'

interface SettingsPatch {
  models?: Partial<Record<Role, string>> // '' switches a role off
  configured?: boolean
  backups?: boolean
  schedule?: Partial<BackupSchedule>
}

const row = (userId: string) => db().prepare('SELECT * FROM settings WHERE user_id = ?').get(userId)

export function get(userId: string): Record<Role, string> {
  const r = row(userId)
  const name = (role: Role) => String(r?.[role] ?? '')
  return { llm: name('llm'), embed: name('embed'), vision: name('vision'), speech: name('speech') }
}

export const isConfigured = (userId: string): boolean => row(userId)?.configured === 1
// On, daily, for an install that has never saved a setting.
export function backups(userId: string): BackupSchedule & { enabled: boolean } {
  const r = row(userId)
  return {
    enabled: r?.backups !== 0,
    every: (r?.backup_every ?? 'day') as BackupSchedule['every'],
    weekday: Number(r?.backup_weekday ?? 0),
    time: { hour: Number(r?.backup_hour ?? 3), zone: String(r?.backup_zone ?? 'UTC') },
    keep: Number(r?.backup_keep ?? 5),
  }
}

export function save(userId: string, { models = {}, configured, backups, schedule = {} }: SettingsPatch): void {
  transaction(() => {
    db().prepare('INSERT OR IGNORE INTO settings (user_id) VALUES (?)').run(userId)
    const set = (column: Role | 'configured' | 'backups' | `backup_${string}`, value: string | number) =>
      db().prepare(`UPDATE settings SET ${column} = ? WHERE user_id = ?`).run(value, userId)
    for (const role of ROLES) if (models[role] !== undefined) set(role, models[role])
    if (configured !== undefined) set('configured', Number(configured))
    if (backups !== undefined) set('backups', Number(backups))
    const { every, weekday, time, keep } = schedule
    if (every !== undefined) set('backup_every', every)
    if (weekday !== undefined) set('backup_weekday', weekday)
    if (time !== undefined) {
      set('backup_hour', time.hour)
      set('backup_zone', time.zone)
    }
    if (keep !== undefined) set('backup_keep', keep)
  })
}

// The cut-off for meaning, as find/floor.ts last measured it: for which
// embedding key, and on how many items.
interface Floor {
  floor: number
  key: string
  items: number
}

export function floor(userId: string): Floor | null {
  const r = row(userId)
  return r?.floor_key == null
    ? null
    : { floor: Number(r.floor), key: String(r.floor_key), items: Number(r.floor_items) }
}

export function saveFloor(userId: string, { floor, key, items }: Floor): void {
  transaction(() => {
    db().prepare('INSERT OR IGNORE INTO settings (user_id) VALUES (?)').run(userId)
    db()
      .prepare('UPDATE settings SET floor = ?, floor_key = ?, floor_items = ? WHERE user_id = ?')
      .run(floor, key, items, userId)
  })
}

// The defaults before 2.0, which OpenAI switches off on 2027-01-14. An install
// that never chose its models would have every save fail from that day.
const RETIRED: Record<string, string> = {
  'gpt-4o-mini': 'gpt-6-luna',
  'gpt-4.1-mini': 'gpt-6-luna',
  'openai/gpt-4o-mini': 'openai/gpt-6-luna',
  'openai/gpt-4.1-mini': 'openai/gpt-6-luna',
}

// At start, before the provider reads the names. Only for a role on a service
// Kothai knows: a gateway of the person's own may serve anything under that name.
export function replaceRetired(userId: string, on: Record<Role, RoleEndpoint>): void {
  const stored = get(userId)
  const models: SettingsPatch['models'] = {}
  for (const role of ROLES)
    if (stored[role] in RETIRED && endpointAt(on[role].baseUrl)) models[role] = RETIRED[stored[role]]
  if (Object.keys(models).length) save(userId, { models })
}

// At start, with replaceRetired: an install connected before there was a speech
// role has it on, with its service's own model, and no visit to Settings.
export function nameSpeech(userId: string, on: Record<Role, RoleEndpoint>): void {
  const r = row(userId)
  const model = endpointAt(on.speech.baseUrl)?.defaults.speech
  if (r && r.speech === null && model) save(userId, { models: { speech: model } })
}

// The library came from an install whose AI ran on the device, which has since
// been removed (move.ts). Without saying so, that install would just go quiet.
export const wasOnDevice = (): boolean =>
  db().prepare("SELECT 1 FROM meta WHERE key = 'was_on_device'").get() !== undefined
