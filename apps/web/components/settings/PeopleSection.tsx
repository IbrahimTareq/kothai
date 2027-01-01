// PEOPLE — who shares this library, and the one-time links that add someone. For
// the owner only: the server refuses everyone else (apps/server/router.ts).
import { useEffect, useState } from 'react'
import type { Invite, Members } from '@kothai/api'
import { Copyable } from './Copyable'
import { RowStatus, SettingsRow } from './SettingsRow'
import { Icon } from '../icons'
import { API, apiError } from '../../data/api'
import { phoneAddress } from '../../domain/phoneAddress'
import { relTime } from '../../util/format'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'

const DAY_MS = 24 * 60 * 60 * 1000
const daysLeft = ({ expiresAt }: Invite) => {
  const days = Math.max(1, Math.ceil((Date.parse(expiresAt) - Date.now()) / DAY_MS))
  return `${days} ${days === 1 ? 'day' : 'days'} left`
}

export function PeopleSection({ networkAddress }: { networkAddress: string | null }) {
  const [people, setPeople] = useState<Members | null>(null)
  // The link just made. The server kept only its hash, so it is shown this once.
  const [made, setMade] = useState<{ id: string; token: string } | null>(null)
  const [arming, setArming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    API.members()
      .then(setPeople)
      .catch(e => setError(apiError(e, 'Could not load who is here. Is the server reachable?')))
  }, [])

  const run = async (change: () => Promise<unknown>, fallback: string) => {
    setBusy(true)
    setError(null)
    try {
      await change()
      setPeople(await API.members())
    } catch (e) {
      setError(apiError(e, fallback))
    }
    setArming(null)
    setBusy(false)
  }
  const invite = () =>
    run(async () => {
      const { invite, token } = await API.invite()
      setMade({ id: invite.id, token })
    }, 'Could not make a link. Check the server and try again.')

  // Opened at localhost, the page's own address is no use to anyone else.
  const address = phoneAddress(location.origin, networkAddress)
  const reach = address?.reach

  return (
    <div className="settings-rows">
      {people?.members.map(m => (
        <SettingsRow
          key={m.id}
          title={m.email}
          icon={<Icon name="person" size={18} />}
          desc={m.owner ? 'You, the owner' : `Joined ${relTime(Date.parse(m.joinedAt))}`}
          action={
            !m.owner &&
            arming !== m.id && (
              <Button tone="ghost" disabled={busy} onClick={() => setArming(m.id)}>
                Remove
              </Button>
            )
          }
        >
          {arming === m.id && (
            <div className="settings-row-extra">
              <Confirm
                danger
                question="They are signed out everywhere, their keys stop working and their chats are deleted. What they saved stays."
                confirmLabel="Remove person"
                busy={busy}
                onConfirm={() => run(() => API.removeMember(m.id), 'Could not remove them. Try again.')}
                onCancel={() => setArming(null)}
              />
            </div>
          )}
        </SettingsRow>
      ))}
      {people?.invites.map(i => (
        <SettingsRow
          key={i.id}
          title="Invitation not used yet"
          icon={<Icon name="clock" size={18} />}
          desc={`Made ${relTime(Date.parse(i.createdAt))} · ${daysLeft(i)}`}
          action={
            <Button
              tone="ghost"
              disabled={busy}
              onClick={() => run(() => API.cancelInvite(i.id), 'Could not cancel it. Try again.')}
            >
              Cancel
            </Button>
          }
        >
          {made?.id === i.id && (
            <>
              <Copyable
                label="Invitation link"
                copy="Copy the invitation link"
                value={`${address?.origin ?? location.origin}/join#${made.token}`}
              />
              <div className="settings-row-extra">
                <p className="settings-row-desc">
                  Copy it now: it is shown only once. Send it to one person; whoever opens it first joins.
                  {reach === 'wifi' && ' It opens on this Wi-Fi only.'}
                </p>
              </div>
              {reach === 'this-computer' && (
                <div className="settings-row-extra">
                  <p className="conn-warn">
                    This link opens on this computer only. To invite someone elsewhere, open Kothai at an address they
                    can reach (see{' '}
                    <a href="https://getkothai.com/docs/running-it/remote-access" target="_blank" rel="noreferrer">
                      Remote access
                    </a>
                    ).
                  </p>
                </div>
              )}
            </>
          )}
        </SettingsRow>
      ))}
      <SettingsRow
        title="Invite someone"
        icon={<Icon name="plus" size={18} />}
        desc="They see, add, edit and delete everything here. AI settings, backups and erasing stay yours, and chats are private to each person."
        action={
          <Button disabled={busy} onClick={invite}>
            Make a link
          </Button>
        }
      >
        {error && <RowStatus tone="error">{error}</RowStatus>}
      </SettingsRow>
    </div>
  )
}
