// Who is signed in here, and changing their password.
import { useState } from 'react'
import type { FormEvent } from 'react'
import { RowStatus, SettingsRow } from './SettingsRow'
import { Icon } from '../icons'
import { API, apiError } from '../../data/api'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'

export function PasswordRow({ email }: { email: string }) {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)

  const toggle = () => {
    setOpen(o => !o)
    setCurrent('')
    setPassword('')
    setError(null)
    setChanged(false)
  }
  const change = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await API.changePassword({ current, password })
      toggle()
      setChanged(true)
    } catch (e) {
      setError(apiError(e, 'Could not change your password. Check the server and try again.'))
    }
    setBusy(false)
  }

  return (
    <SettingsRow
      title="Password"
      icon={<Icon name="key" size={18} />}
      desc={`You sign in as ${email}.`}
      action={<Button onClick={toggle}>{open ? 'Cancel' : 'Change…'}</Button>}
    >
      {open && (
        <form className="settings-row-extra keys-new" onSubmit={change}>
          <Input
            autoFocus
            className="settings-input"
            type="password"
            autoComplete="current-password"
            placeholder="Current password"
            aria-label="Current password"
            value={current}
            onChange={e => setCurrent(e.currentTarget.value)}
          />
          <Input
            className="settings-input"
            type="password"
            autoComplete="new-password"
            placeholder="New password"
            aria-label="New password"
            value={password}
            onChange={e => setPassword(e.currentTarget.value)}
          />
          <Button type="submit" tone="solid" disabled={busy || !current || !password}>
            {busy ? 'Changing…' : 'Change password'}
          </Button>
          <p className="settings-row-desc">Your other browsers are signed out. Phones and keys keep working.</p>
        </form>
      )}
      {error && <RowStatus tone="error">{error}</RowStatus>}
      {changed && <RowStatus>Password changed. Your other browsers are signed out.</RowStatus>}
    </SettingsRow>
  )
}
