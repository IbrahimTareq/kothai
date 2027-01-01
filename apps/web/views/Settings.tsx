// Settings.tsx — an index of pages, each line saying how that part stands
// now, where it has a state. It was one scroll of eight sections with a paragraph on every row, and
// what you check weekly sat among what you set once.
//
// A page is an id in app/router.ts and an entry in PAGES. Its content is built
// from <SettingsRow> and <SettingsFold> (components/settings/SettingsRow.tsx): a
// row is a title and one short sentence, with its control on the right, and
// expands in place. What an action costs is said where it is confirmed. A page
// is one list; a heading over a single row only said the row's name twice.
import { useState, useEffect } from 'react'
import type { ReactNode } from 'react'
import { SettingsRow, RowStatus } from '../components/settings/SettingsRow'
import { AdvancedAi } from '../components/settings/AdvancedAi'
import { AiActivity } from '../components/settings/AiActivity'
import { ConnectionPanel } from '../components/settings/ConnectionPanel'
import { ImportSection } from '../components/settings/ImportSection'
import { AccessSection } from '../components/settings/AccessSection'
import { PasswordRow } from '../components/settings/PasswordRow'
import { PeopleSection } from '../components/settings/PeopleSection'
import { RestoreRow } from '../components/settings/RestoreRow'
import { BackupsRow } from '../components/settings/BackupsRow'
import { TrashSection } from '../components/settings/TrashSection'
import { Icon } from '../components/icons'
import { API, apiError } from '../data/api'
import { settingsLine } from '../domain/settingsLine'
import type { Backups, Jobs, Key, Members, Settings as SettingsData, Status, WipeResult } from '@kothai/api'
import { Button } from '../ui/Button'
import { PageHeader } from '../ui/PageHeader'
import { Segmented } from '../ui/Segmented'
import { Confirm } from '../ui/Confirm'

interface Shown {
  networkAddress: string | null
  account: Status['account']
}

// `owner`: not there for someone the owner invited. The server refuses them what
// is on it (apps/server/router.ts).
const PAGES: Record<
  string,
  { title: string; icon: string; summary?: string; owner?: true; body: (p: Shown) => ReactNode }
> = {
  'settings:ai': { title: 'AI', icon: 'spark', owner: true, body: () => <AiPage /> },
  'settings:import': { title: 'Import', icon: 'import', body: () => <ImportSection /> },
  'settings:backups': { title: 'Backups & data', icon: 'disk', owner: true, body: () => <BackupsPage /> },
  'settings:trash': {
    title: 'Trash',
    icon: 'trash',
    summary: 'Things you delete stay here for 30 days, then they are gone for good.',
    body: ({ account }) => <TrashSection canEmpty={account.owner} />,
  },
  'settings:people': {
    title: 'People',
    icon: 'person',
    owner: true,
    body: ({ networkAddress }) => <PeopleSection networkAddress={networkAddress} />,
  },
  'settings:keys': {
    title: 'Phone & keys',
    icon: 'key',
    body: ({ networkAddress }) => <AccessSection networkAddress={networkAddress} />,
  },
}

type Theme = 'dark' | 'light'

export function SettingsView({
  nav,
  navigate,
  theme,
  setTheme,
  networkAddress,
  account,
}: Shown & {
  nav: string
  navigate: (nav: string) => void
  theme: Theme
  setTheme: (t: Theme) => void
}) {
  const page = PAGES[nav]?.owner && !account.owner ? undefined : PAGES[nav]
  return (
    <div className="settings-view">
      <PageHeader
        title={page?.title ?? 'Settings'}
        trail={page && [{ key: 'settings', label: 'Settings', onClick: () => navigate('settings') }]}
        summary={page?.summary && <p className="settings-row-desc">{page.summary}</p>}
      />
      <div className="settings-body">
        {page ? page.body({ networkAddress, account }) : <Index {...{ navigate, theme, setTheme, account }} />}
      </div>
    </div>
  )
}

function Index({
  navigate,
  theme,
  setTheme,
  account,
}: {
  account: Status['account']
  navigate: (nav: string) => void
  theme: Theme
  setTheme: (t: Theme) => void
}) {
  // Each arrives by itself, and one that fails leaves its line blank: the page
  // behind it says what went wrong.
  const [cfg, setCfg] = useState<SettingsData | null>(null)
  const [jobs, setJobs] = useState<Jobs | null>(null)
  const [backups, setBackups] = useState<Backups | null>(null)
  const [keys, setKeys] = useState<Key[] | null>(null)
  const [people, setPeople] = useState<Members | null>(null)
  const { owner } = account
  useEffect(() => {
    API.keys()
      .then(setKeys)
      .catch(() => {})
    if (!owner) return
    API.settings()
      .then(setCfg)
      .catch(() => {})
    API.jobs()
      .then(setJobs)
      .catch(() => {})
    API.backups()
      .then(setBackups)
      .catch(() => {})
    API.members()
      .then(setPeople)
      .catch(() => {})
  }, [owner])
  const lines: Record<string, { text: string; alert?: true } | null> = {
    'settings:ai': cfg && settingsLine.ai(cfg, jobs),
    'settings:backups': backups && settingsLine.backups(backups),
    'settings:people': people && settingsLine.people(people),
    'settings:keys': keys && settingsLine.keys(keys),
  }
  const pages = Object.entries(PAGES).filter(([, page]) => owner || !page.owner)

  return (
    <>
      <nav className="settings-rows" aria-label="Settings">
        {pages.map(([id, { title, icon }]) => (
          <a
            key={id}
            className="settings-row settings-link"
            href={id.replace('settings:', '/settings/')}
            onClick={e => {
              // Left to the browser: a click asking for a new tab.
              if (e.metaKey || e.ctrlKey || e.shiftKey) return
              e.preventDefault()
              navigate(id)
            }}
          >
            <span className="settings-row-icon">
              <Icon name={icon} size={18} />
            </span>
            <span className="settings-row-title">{title}</span>
            <span className="settings-link-state" data-alert={lines[id]?.alert}>
              {lines[id]?.text}
            </span>
            <Icon name="chevron" size={16} />
          </a>
        ))}
      </nav>
      <div className="settings-rows settings-foot">
        {/* Phone-only, and hidden above --bp-md by settings.css: this
            exists because the phone tab bar has no room for a theme
            switch and the topbar it used to sit in was given back to
            content. The desktop rail still carries its own button, so
            showing this there would be two controls for one setting. */}
        <SettingsRow
          className="settings-row settings-appearance"
          title="Theme"
          icon={<Icon name="theme" size={18} />}
          action={
            <Segmented
              label="Theme"
              value={theme}
              onChange={setTheme}
              options={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          }
        />
        <PasswordRow email={account.email} />
        <SignOutRow />
      </div>
    </>
  )
}

function SignOutRow() {
  const [error, setError] = useState<string | null>(null)
  return (
    <SettingsRow
      title="This browser"
      icon={<Icon name="web" size={18} />}
      desc="Signing out leaves your keys working."
      action={
        // Reloading lands on the server's own sign-in page. Only once
        // signed out: reloading after a failure looked like it worked.
        <Button
          onClick={() =>
            API.signOut().then(
              () => window.location.reload(),
              e => setError(apiError(e, 'Could not sign out. Check the server and try again.')),
            )
          }
        >
          Sign out
        </Button>
      }
    >
      {error && <RowStatus tone="error">{error}</RowStatus>}
    </SettingsRow>
  )
}

function AiPage() {
  const [cfg, setCfg] = useState<SettingsData | null>(null)
  const [failed, setFailed] = useState(false)
  // Bumped when a role gets its first model, which can leave saves to read.
  const [woke, setWoke] = useState(0)
  useEffect(() => {
    API.settings()
      .then(setCfg)
      .catch(() => setFailed(true))
  }, [])
  if (failed) return <RowStatus tone="error">Could not load your AI settings. Is the server reachable?</RowStatus>
  if (!cfg) return <div className="settings-loading">Loading…</div>
  return (
    <div className="settings-rows">
      <ConnectionPanel cfg={cfg} onChanged={setCfg} />
      <AiActivity nudge={woke} />
      <AdvancedAi cfg={cfg} onChanged={setCfg} onWoke={() => setWoke(n => n + 1)} />
    </div>
  )
}

function BackupsPage() {
  return (
    <>
      <div className="settings-rows">
        <BackupsRow />
        <SettingsRow
          title="Download a copy"
          icon={<Icon name="download" size={18} />}
          tip="A backup has your whole library, images included, and can be restored here. The export is JSON, without the images."
          desc="To keep somewhere else, in case this disk fails."
          action={
            <>
              <Button asChild>
                <a href={API.links.export} download>
                  Export
                </a>
              </Button>
              <Button asChild>
                <a href={API.links.backupNow} download>
                  Backup
                </a>
              </Button>
            </>
          }
        />
        <RestoreRow />
      </div>
      <div className="settings-rows settings-foot">
        <EraseRow />
      </div>
    </>
  )
}

function EraseRow() {
  const [wipeArmed, setWipeArmed] = useState(false)
  const [wiping, setWiping] = useState(false)
  const [wipeResult, setWipeResult] = useState<WipeResult | null>(null)
  const [wipeError, setWipeError] = useState<string | null>(null)

  // Danger zone. The typed token is the confirmation — it's sent to the
  // server, which enforces it independently (see apps/server/routes/wipe.ts), so
  // this input is a deliberate speed bump rather than the only thing standing
  // between a stray click and every note the user has.
  const WIPE_TOKEN = 'DELETE'

  const wipeAll = async () => {
    // <Confirm> only calls this once DELETE has been typed.
    if (wiping) return
    setWiping(true)
    setWipeError(null)
    try {
      const result = await API.wipe(WIPE_TOKEN)
      setWipeResult(result)
      setWipeArmed(false)
    } catch (e) {
      setWipeError(apiError(e, 'Could not erase your data. Check the server and try again.'))
      setWipeResult(null)
    }
    setWiping(false)
  }

  const summarizeWipe = (r: WipeResult) => {
    const c = r.cleared
    if (!c.items && !c.spaces && !c.chats) return 'There was nothing left to erase.'
    const parts = [`Erased ${c.items} note${c.items === 1 ? '' : 's'}`]
    if (c.spaces > 0) parts.push(`${c.spaces} space${c.spaces === 1 ? '' : 's'}`)
    if (c.chats > 0) parts.push(`${c.chats} chat${c.chats === 1 ? '' : 's'}`)
    return `${parts.join(', ')}. Your models and settings are untouched.`
  }

  return (
    <SettingsRow
      title="Erase all data"
      icon={<Icon name="erase" size={18} />}
      desc="Notes, spaces, chats, tags and images."
      action={
        !wipeArmed && (
          <Button
            danger
            onClick={() => {
              setWipeArmed(true)
              setWipeError(null)
              setWipeResult(null)
            }}
          >
            Erase…
          </Button>
        )
      }
    >
      {wipeArmed && (
        <div className="settings-row-extra">
          <Confirm
            danger
            guard={WIPE_TOKEN}
            question={
              <>
                This cannot be undone. Your models and settings stay. Download a backup first if there’s any doubt. Type{' '}
                <b>{WIPE_TOKEN}</b> to confirm.
              </>
            }
            confirmLabel="Erase everything"
            busyLabel="Erasing…"
            busy={wiping}
            onConfirm={wipeAll}
            onCancel={() => setWipeArmed(false)}
          />
        </div>
      )}
      {wipeResult && <RowStatus>{summarizeWipe(wipeResult)}</RowStatus>}
      {wipeError && <RowStatus tone="error">{wipeError}</RowStatus>}
    </SettingsRow>
  )
}
