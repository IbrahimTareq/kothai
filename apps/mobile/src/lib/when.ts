export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "11 months ago", for a save looked back on: a date has to be worked out.
export function ago(iso: string, now = Date.now()): string {
  const months = Math.floor((now - new Date(iso).getTime()) / (30.44 * 24 * 60 * 60_000))
  if (months < 2) return 'a month ago'
  if (months < 12) return `${months} months ago`
  return months < 24 ? 'a year ago' : `${Math.floor(months / 12)} years ago`
}

// "now", "5m", "3h", "2d", then the date.
export function when(iso: string, now = Date.now()): string {
  const at = new Date(iso)
  const minutes = Math.floor((now - at.getTime()) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / 1440)}d`
  const date = `${at.getDate()} ${MONTHS[at.getMonth()]}`
  return at.getFullYear() === new Date(now).getFullYear() ? date : `${date} ${at.getFullYear()}`
}
