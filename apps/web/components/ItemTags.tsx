// A save's tags in the expanded view, to add to and take from: the few that say
// most, and the rest at a press.
import { useEffect, useState } from 'react'
import { shownTags } from '@kothai/api/tags'
import { Chip } from '../ui/Chip'

export function ItemTags({ tags: saved, onSave }: { tags: string[]; onSave: (tags: string[]) => void }) {
  const [tags, setTags] = useState(saved)
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  useEffect(() => setTags(saved), [saved])
  const shown = all ? tags : shownTags(tags)
  const more = tags.length - shown.length

  const commit = (next: string[]) => {
    setTags(next)
    onSave(next)
  }
  const add = () => {
    const t = draft.trim()
    if (t && !tags.includes(t)) commit([...tags, t])
    setDraft('')
    setAdding(false)
  }
  return (
    <>
      {shown.map(t => (
        <Chip compact key={t} removeLabel={`Remove tag ${t}`} onRemove={() => commit(tags.filter(x => x !== t))}>
          {t}
        </Chip>
      ))}
      {more > 0 && (
        <Chip compact add aria-label={`Show ${more} more`} onClick={() => setAll(true)}>
          +{more}
        </Chip>
      )}
      {adding ? (
        <input
          className="exp-tag-input"
          autoFocus
          value={draft}
          aria-label="New tag"
          placeholder="Tag…"
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') add()
            if (e.key === 'Escape') {
              setAdding(false)
              setDraft('')
            }
          }}
          onBlur={add}
        />
      ) : (
        <Chip
          compact
          add
          onClick={() => {
            setAll(true) // a new one goes last, out of sight of the few
            setAdding(true)
          }}
        >
          + Tag
        </Chip>
      )}
    </>
  )
}
