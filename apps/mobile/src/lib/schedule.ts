// How the Backups page says when a backup is made: the web's rules
// (apps/web/components/settings/BackupsRow.tsx).
import type { Backups, BackupSchedule } from '@kothai/api'

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const EVERY = { day: 'Daily', week: 'Weekly', month: 'Monthly' }
export const LIMITS = [1, 3, 5, 7, 14, 30]

export const zoneHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone

// Names the zone only where it is not this phone's: a schedule nobody has set is
// in UTC, and "3:00 AM" alone would be read as theirs.
export function hourName({ hour, zone }: BackupSchedule['time'], here: string): string {
  const name = `${hour % 12 || 12}:00 ${hour < 12 ? 'AM' : 'PM'}`
  return zone === here ? name : `${name} ${zone.replace(/_/g, ' ')}`
}

export function scheduleLine({ every, weekday, time, keep }: BackupSchedule, here: string): string {
  const day = { day: 'Every day', week: `Every ${WEEKDAYS[weekday]}`, month: 'On the 1st of each month' }[every]
  return `${day}, soon after ${hourName(time, here)}. ${keep === 1 ? 'Only the newest is kept' : `The newest ${keep} are kept`}`
}

// Up to 3.2 a server turned backups on and off, and had no schedule to change.
export const hasSchedule = (b: Backups) => b.every !== undefined

export function sizeOf(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  // A new library's is a few KB, and "0 MB" reads as empty.
  return bytes > 0 && bytes < 5e5 ? 'under 1 MB' : `${Math.round(bytes / 1e6)} MB`
}
