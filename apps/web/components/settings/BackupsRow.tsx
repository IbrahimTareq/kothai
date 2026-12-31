// Settings row for the backups Kothai keeps by itself in data/backups
// (apps/server/backups.ts): whether they are made, on what schedule, when the last
// was, why it was not, and a download of each kept copy.
//
// The downloads are not a convenience. On a PaaS the volume has no other way
// out, and a copy that stays on the disk it protects is lost with that disk.
import { useEffect, useState } from 'react'
import { SettingsFold, SettingsRow, RowStatus } from './SettingsRow'
import { Icon } from '../icons'
import { API, apiError } from '../../data/api'
import { relTime, fmtSize } from '../../util/format'
import type { Backups, BackupSchedule } from '@kothai/api'
import type { Body } from '@kothai/api/requests'
import { Button } from '../../ui/Button'
import { Menu } from '../../ui/Menu'
import { Segmented } from '../../ui/Segmented'

const KIND = { 'before-restore': 'Before a restore', 'before-merge': 'Before merging duplicates' }

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// Names the zone only where it is not the reader's: a schedule nobody has set
// is in UTC, and "3:00 AM" alone would be read as theirs.
function hourName({ hour, zone }: BackupSchedule['time'], here: string): string {
  const name = new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return zone === here ? name : `${name} ${zone.replace(/_/g, ' ')}`
}

function backupTime({ every, weekday, time }: BackupSchedule, here: string): string {
  const day = { day: 'Every day', week: `Every ${WEEKDAYS[weekday]}`, month: 'On the 1st of each month' }[every]
  return `${day}, soon after ${hourName(time, here)}`
}

const LIMITS = [1, 3, 5, 7, 14, 30]
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

function Pick({
  label,
  text,
  value,
  options,
  name,
  disabled,
  onPick,
}: {
  label: string
  text: string
  value: number | null // null when none of the options is what is set
  options: number[]
  name: (option: number) => string
  disabled: boolean
  onPick: (option: number) => void
}) {
  return (
    <Menu
      align="end"
      empty=""
      trigger={
        <Button aria-label={`${label}: ${text}`} disabled={disabled}>
          {text}
          <Icon name="chevron" size={14} />
        </Button>
      }
      items={options.map(o => ({
        key: String(o),
        label: name(o),
        trailing: o === value && <Icon name="check" size={14} />,
        onSelect: () => onPick(o),
      }))}
    />
  )
}

// When one is made and how many are kept: shown only while they are on.
function Schedule({
  data,
  disabled,
  onChange,
}: {
  data: Backups
  disabled: boolean
  onChange: (change: Body<'backups'>) => void
}) {
  const { every, weekday, time, keep, files } = data
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  const latest = files.find(f => f.kind === 'daily')
  return (
    <SettingsFold
      title="Schedule"
      icon={<Icon name="clock" size={18} />}
      desc={`${backupTime(data, here)}. ${keep === 1 ? 'Only the newest is kept.' : `The newest ${keep} are kept.`}`}
    >
      <SettingsRow
        title="How often"
        desc={every === 'month' ? 'On the 1st of each month.' : undefined}
        action={
          <Segmented
            label="How often"
            value={every}
            onChange={v => onChange({ every: v })}
            disabled={disabled}
            options={[
              { value: 'day', label: 'Daily' },
              { value: 'week', label: 'Weekly' },
              { value: 'month', label: 'Monthly' },
            ]}
          />
        }
      />
      {every === 'week' && (
        <SettingsRow
          title="Day"
          action={
            <Pick
              label="Day"
              text={WEEKDAYS[weekday]}
              value={weekday}
              options={[1, 2, 3, 4, 5, 6, 0]}
              name={d => WEEKDAYS[d]}
              disabled={disabled}
              onPick={d => onChange({ weekday: d })}
            />
          }
        />
      )}
      <SettingsRow
        title="Time"
        action={
          <Pick
            label="Time"
            text={hourName(time, here)}
            value={time.zone === here ? time.hour : null}
            options={HOURS}
            name={hour => hourName({ hour, zone: here }, here)}
            disabled={disabled}
            onPick={hour => onChange({ time: { hour, zone: here } })}
          />
        }
      />
      <SettingsRow
        title="Backups to keep"
        desc={`Each is a full copy${latest ? `, now ${fmtSize(latest.size)}` : ''}. Older ones are deleted when the next is made.`}
        action={
          <Pick
            label="Backups to keep"
            text={String(keep)}
            value={keep}
            options={LIMITS}
            name={String}
            disabled={disabled}
            onPick={n => onChange({ keep: n })}
          />
        }
      />
    </SettingsFold>
  )
}

export function BackupsRow() {
  const [data, setData] = useState<Backups | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    API.backups()
      .then(setData)
      .catch(e => setError(apiError(e, 'Could not load your backups. Is the server reachable?')))
  }, [])

  const change = async (to: Body<'backups'>) => {
    setSaving(true)
    setError(null)
    try {
      setData(await API.setBackups(to))
    } catch (e) {
      setError(apiError(e, 'Could not change that. Check the server and try again.'))
    }
    setSaving(false)
  }

  const latest = data?.files.find(f => f.kind === 'daily')
  const status = !data
    ? null
    : !data.enabled
      ? 'Off. Nothing is backed up by itself.'
      : latest
        ? `Last backup ${relTime(Date.parse(latest.at))}`
        : 'The first is made within the hour.'
  // The dot says all is well, so not over a failure, nor before there is a copy.
  const well = data?.enabled && latest && !data.failure

  return (
    <>
      <SettingsRow
        className="settings-row settings-lead"
        icon={<Icon name="disk" size={36} />}
        title="Automatic backups"
        desc={
          status && (
            <span role="status" className={well ? 'settings-ok' : undefined}>
              {status}
            </span>
          )
        }
        action={
          data && (
            <Segmented
              label="Automatic backups"
              value={data.enabled ? 'on' : 'off'}
              onChange={v => change({ enabled: v === 'on' })}
              disabled={saving}
              options={[
                { value: 'on', label: 'On' },
                { value: 'off', label: 'Off' },
              ]}
            />
          )
        }
      >
        {data?.failure && (
          <RowStatus tone="error">
            The last backup failed {relTime(Date.parse(data.failure.at))}: {data.failure.error} Kothai tries again every
            hour.
          </RowStatus>
        )}
        {error && <RowStatus tone="error">{error}</RowStatus>}
      </SettingsRow>
      {data?.enabled && <Schedule data={data} disabled={saving} onChange={change} />}
      {data && data.files.length > 0 && (
        <SettingsFold
          title="Kept backups"
          icon={<Icon name="archive" size={18} />}
          desc={`${data.files.length} on this disk.`}
        >
          <ul className="file-list">
            {data.files.map(f => (
              <li key={f.name} className="file-row">
                <span className="file-name" title={f.name}>
                  {new Date(f.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                  {f.kind !== 'daily' && ` · ${KIND[f.kind]}`}
                </span>
                <span className="file-size meta">{fmtSize(f.size)}</span>
                <Button asChild size="xs" tone="ghost">
                  <a href={API.links.backup(f.name)} download>
                    Download
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        </SettingsFold>
      )}
    </>
  )
}
