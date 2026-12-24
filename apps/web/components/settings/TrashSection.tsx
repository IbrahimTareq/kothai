// TRASH — what was deleted in the last thirty days, to put back or be rid of.
import { useEffect, useRef, useState } from 'react'
import { ApiRequestError } from '@kothai/api'
import { SettingsRow, RowStatus } from './SettingsRow'
import { CAT, Icon } from '../icons'
import { API, apiError } from '../../data/api'
import { sourceLabel } from '../../domain/source'
import type { UIItem } from '../../types'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'

type Trashed = UIItem & { daysLeft: number }

const timeLeft = (days: number) => (days < 1 ? 'Less than a day left' : days === 1 ? '1 day left' : `${days} days left`)

export function TrashSection() {
  // `said` stands where an entry was. With nothing in its place the next one
  // would move up under the pointer, and a double click restore that as well.
  const [entries, setEntries] = useState<{ item: Trashed; said?: string }[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [emptying, setEmptying] = useState(false)
  useEffect(() => {
    API.trash()
      .then(items => setEntries(items.map(item => ({ item }))))
      .catch(e => setFailed(apiError(e, 'Could not load the trash. Is the server reachable?')))
  }, [])

  if (failed) return <RowStatus tone="error">{failed}</RowStatus>
  if (!entries) return <div className="settings-loading">Loading…</div>
  const left = entries.filter(e => !e.said).length
  const gone = (id: string, said: string) =>
    setEntries(list => (list ?? []).map(e => (e.item.id === id ? { ...e, said } : e)))

  return (
    <>
      <ul className="trash-list">
        {entries.map(({ item, said }) => (
          <TrashRow key={item.id} item={item} said={said} locked={emptying} onGone={words => gone(item.id, words)} />
        ))}
      </ul>
      {left === 0 && (
        <div className="settings-loading" role="status">
          Nothing in the trash
        </div>
      )}
      {left > 0 && (
        <div className="settings-rows settings-foot">
          <EmptyRow count={left} busy={emptying} setBusy={setEmptying} onEmptied={() => setEntries([])} />
        </div>
      )}
    </>
  )
}

function TrashRow({
  item,
  said,
  locked,
  onGone,
}: {
  item: Trashed
  said?: string
  locked: boolean
  onGone: (said: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const row = useRef<HTMLLIElement>(null)
  // The button that was pressed is disabled or gone by now, which drops focus
  // on <body>: a keyboard would start again from the top of the page.
  useEffect(() => {
    if ((said || error) && document.activeElement === document.body) row.current?.focus()
  }, [said, error])

  // What its card says for one without a title.
  const title = item.title || item.host || sourceLabel(item)
  const restore = async () => {
    setBusy(true)
    setError(null)
    try {
      await API.restoreFromTrash(item.id)
      onGone(`Restored “${title}”`)
    } catch (e) {
      // Restored or emptied on another device since this list was read.
      if (e instanceof ApiRequestError && e.code === 'not_found') onGone(`No longer in the trash: “${title}”`)
      else setError(apiError(e, 'Could not restore it. Check the server and try again.'))
    }
    setBusy(false)
  }

  return (
    <li ref={row} className="trash-row" tabIndex={-1}>
      {said ? (
        <RowStatus>{said}</RowStatus>
      ) : (
        <>
          <span className="trash-thumb">
            {item.thumb ? <img src={item.thumb} alt="" loading="lazy" /> : <Icon name={CAT[item.type].glyph} />}
          </span>
          <SettingsRow
            title={title}
            desc={timeLeft(item.daysLeft)}
            action={
              <Button aria-label={`Restore ${title}`} disabled={busy || locked} onClick={restore}>
                Restore
              </Button>
            }
          >
            {error && <RowStatus tone="error">{error}</RowStatus>}
          </SettingsRow>
        </>
      )}
    </li>
  )
}

function EmptyRow({
  count,
  busy,
  setBusy,
  onEmptied,
}: {
  count: number
  busy: boolean
  setBusy: (busy: boolean) => void
  onEmptied: () => void
}) {
  const [arming, setArming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const empty = async () => {
    setBusy(true)
    setError(null)
    try {
      await API.emptyTrash()
      onEmptied()
    } catch (e) {
      // In the question's place: under it, the words were below the screen.
      setArming(false)
      setError(apiError(e, 'Could not empty the trash. Check the server and try again.'))
    }
    setBusy(false)
  }
  return (
    <SettingsRow
      title="Empty trash"
      desc="Deletes everything here now."
      action={!arming && <Button onClick={() => setArming(true)}>Empty…</Button>}
    >
      {arming && (
        <div className="settings-row-extra">
          <Confirm
            danger
            question={`Delete ${count.toLocaleString('en')} ${count === 1 ? 'item' : 'items'} for good? This cannot be undone.`}
            confirmLabel="Empty trash"
            busyLabel="Emptying…"
            busy={busy}
            onConfirm={empty}
            onCancel={() => setArming(false)}
          />
        </div>
      )}
      {error && <RowStatus tone="error">{error}</RowStatus>}
    </SettingsRow>
  )
}
