// TRASH — what was deleted in the last thirty days, to put back or be rid of.
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ApiRequestError } from '@kothai/api'
import type { TrashedItem } from '@kothai/api'
import { SettingsRow, RowStatus } from './SettingsRow'
import { Icon } from '../icons'
import { CAT } from '../../domain/categories'
import { API, apiError } from '../../data/api'
import { sourceLabel } from '../../domain/source'
import type { UIItem } from '../../types'
import { Button } from '../../ui/Button'
import { Confirm } from '../../ui/Confirm'

type Trashed = UIItem & Pick<TrashedItem, 'deletedAt' | 'daysLeft'>

const timeLeft = (days: number) => (days < 1 ? 'Less than a day left' : days === 1 ? '1 day left' : `${days} days left`)

// `canEmpty`: the owner. Emptied, a deletion is past undoing by anyone.
export function TrashSection({ canEmpty }: { canEmpty: boolean }) {
  // `said` stands where an entry was. With nothing in its place the next one
  // would move up under the pointer, and a double click restore that as well.
  const [entries, setEntries] = useState<{ item: Trashed; said?: string }[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [emptying, setEmptying] = useState(false)
  const load = () =>
    API.trash()
      .then(items => setEntries(items.map(item => ({ item }))))
      .catch(e => setFailed(apiError(e, 'Could not load the trash. Is the server reachable?')))
  useEffect(() => {
    load()
  }, [])
  // How often it was emptied: focus goes to what is left each time, since the
  // question that had it is gone.
  const [emptied, setEmptied] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const nothing = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (emptied) (nothing.current ?? list.current)?.focus()
  }, [emptied])

  if (failed) return <RowStatus tone="error">{failed}</RowStatus>
  if (!entries) return <div className="settings-loading">Loading…</div>
  const left = entries.filter(e => !e.said).length
  const gone = (id: string, said: string) =>
    setEntries(list => (list ?? []).map(e => (e.item.id === id ? { ...e, said } : e)))

  const empty = async () => {
    setEmptying(true)
    try {
      // The first is the newest. Read again after: what was deleted elsewhere
      // since this list was read is still there.
      await API.emptyTrash(entries[0].item.deletedAt)
      await load()
      setEmptied(n => n + 1)
    } finally {
      setEmptying(false)
    }
  }

  return (
    <>
      <ul ref={list} className="trash-list" tabIndex={-1}>
        {entries.map(({ item, said }) => (
          <TrashRow key={item.id} item={item} said={said} locked={emptying} onGone={words => gone(item.id, words)} />
        ))}
      </ul>
      {left === 0 && (
        <div ref={nothing} className="settings-loading" role="status" tabIndex={-1}>
          Nothing in the trash
        </div>
      )}
      {canEmpty && left > 0 && (
        <div className="settings-rows settings-foot">
          <EmptyRow key={emptied} count={left} busy={emptying} empty={empty} />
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

  // What its card says for one without a title, and shows for an image without
  // a small picture.
  const title = item.title || item.host || sourceLabel(item)
  const picture = item.thumb || (item.type === 'image' && item.file)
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
            {picture ? <img src={picture} alt="" loading="lazy" /> : <Icon name={CAT[item.type].glyph} />}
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

function EmptyRow({ count, busy, empty }: { count: number; busy: boolean; empty: () => Promise<void> }) {
  const [arming, setArming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const ask = () => {
    setError(null)
    setArming(true)
  }
  // Both ways back from the question, which had focus.
  const back = () => {
    flushSync(() => setArming(false))
    button.current?.focus()
  }
  const confirm = () =>
    empty().catch(e => {
      // In the question's place: under it, the words were below the screen.
      setError(apiError(e, 'Could not empty the trash. Check the server and try again.'))
      back()
    })
  return (
    <SettingsRow
      title="Empty trash"
      icon={<Icon name="trash" size={18} />}
      desc="Deletes everything here now."
      action={
        !arming && (
          <Button ref={button} onClick={ask}>
            Empty…
          </Button>
        )
      }
    >
      {arming && (
        <div className="settings-row-extra">
          <Confirm
            danger
            cancelFirst
            question={`Delete ${count.toLocaleString('en')} ${count === 1 ? 'item' : 'items'} for good? This cannot be undone.`}
            confirmLabel="Empty trash"
            busyLabel="Emptying…"
            busy={busy}
            onConfirm={confirm}
            onCancel={back}
          />
        </div>
      )}
      {error && <RowStatus tone="error">{error}</RowStatus>}
    </SettingsRow>
  )
}
