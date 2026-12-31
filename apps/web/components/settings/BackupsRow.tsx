// Settings row for the backups Kothai keeps by itself in data/backups
// (apps/server/backups.ts): whether the daily one runs, when it last did, why it
// did not, and a download of each kept copy.
//
// The downloads are not a convenience. On a PaaS the volume has no other way
// out, and a copy that stays on the disk it protects is lost with that disk.
import { useEffect, useState } from 'react'
import { SettingsFold, SettingsRow, RowStatus } from './SettingsRow'
import { Icon } from '../icons'
import { API, apiError } from '../../data/api'
import { relTime, fmtSize } from '../../util/format'
import type { Backups } from '@kothai/api'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'

const KIND = { 'before-restore': 'Before a restore', 'before-merge': 'Before merging duplicates' }

export function BackupsRow() {
  const [data, setData] = useState<Backups | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    API.backups()
      .then(setData)
      .catch(e => setError(apiError(e, 'Could not load your backups. Is the server reachable?')))
  }, [])

  const toggle = async (enabled: boolean) => {
    setSaving(true)
    setError(null)
    try {
      setData(await API.setBackups(enabled))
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
              onChange={v => toggle(v === 'on')}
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
      {data && data.files.length > 0 && (
        <SettingsFold
          title="Kept backups"
          icon={<Icon name="archive" size={18} />}
          desc={`${data.files.length} on this disk. The newest 5 daily ones are kept.`}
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
