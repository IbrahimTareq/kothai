// The alert bars across the top of the window: for an install whose on-device
// models were removed, pointing to Settings, where an endpoint turns AI back on;
// and for a daily backup that failed (apps/server/backups.ts).
import { useState } from 'react'
import type { Status } from '@kothai/api'
import { Button } from '../ui/Button'
import { Icon } from './icons'

// Dismissed for good on this browser: the notice is a pointer, not a nag, and
// the Connection panel in Settings says the same thing for as long as AI is off.
const UPGRADE_DISMISSED = 'kothai-upgrade-banner-dismissed'

// Shown only while the server reports upgradeNeeded, so it goes by itself once
// any role has an endpoint.
export function UpgradeBanner({ upgradeNeeded, onConnect }: { upgradeNeeded: boolean; onConnect: () => void }) {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(UPGRADE_DISMISSED) === '1')
  if (!upgradeNeeded || dismissed) return null
  return (
    <p className="upgrade-banner">
      {/* The whole sentence ran to three lines plus the link on a phone and
          pushed its first line off the top of the bar; there it is cut to
          the fact and the way out. */}
      <span className="upgrade-long">
        On-device models were removed. Connect an endpoint to turn AI back on. Ollama keeps everything on your machine.
      </span>
      <span className="upgrade-short">On-device models were removed.</span>
      <a
        href="/settings/ai"
        onClick={e => {
          e.preventDefault()
          onConnect()
          // Opens the Connection panel's picker (ConnectionPanel reads it).
          history.replaceState(null, '', '/settings/ai#connect')
        }}
      >
        Connect a service
      </a>
      <Button
        size="icon"
        tone="ghost"
        aria-label="Dismiss"
        onClick={() => {
          localStorage.setItem(UPGRADE_DISMISSED, '1')
          setDismissed(true)
        }}
      >
        <Icon name="close" size={14} />
      </Button>
    </p>
  )
}

// Not dismissible, unlike the upgrade notice: a library with no recent backup
// is worth a nag. The container log was the only other place a failure showed,
// and nobody reads that daily. It goes by itself once a backup succeeds.
export function BackupBanner({ failure, onOpen }: { failure: Status['backupFailure']; onOpen: () => void }) {
  if (!failure) return null
  return (
    <p className="upgrade-banner">
      {/* As above: on a phone the whole sentence pushes its first line off the
          top of the bar, so there it is cut to the fact. */}
      <span className="upgrade-long">Kothai couldn't make today's backup. {failure.error}</span>
      <span className="upgrade-short">Today's backup failed.</span>
      <a
        href="/settings/backups"
        onClick={e => {
          e.preventDefault()
          onOpen()
        }}
      >
        See backups
      </a>
    </p>
  )
}
