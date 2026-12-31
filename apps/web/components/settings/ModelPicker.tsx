// ModelPicker.tsx — the model-name field in Settings.
import { useState, useEffect } from 'react'
import { Icon } from '../icons'
import type { ModelOption } from '@kothai/api'
import { relevantModels } from '@kothai/api/models'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import { modelMark } from '../../domain/modelMark'
import { Popover } from '../../ui/Popover'

export type Role = 'llm' | 'embed' | 'vision' | 'speech'

// A role-shaped example beats a generic one: the placeholder is the only hint
// on the screen about what an id for THIS role looks like.
const ROLE_PLACEHOLDER: Record<Role, string> = {
  llm: 'e.g. gpt-6-luna',
  embed: 'e.g. text-embedding-3-small',
  vision: 'e.g. gpt-6-luna',
  speech: 'e.g. gpt-transcribe',
}

// Model names are endpoint-defined ids, not a curated catalogue, so this is a
// free-text field with the endpoint's list as suggestions rather than a radio
// group.
export function RemoteModelField({
  role,
  providerId,
  label,
  value,
  options,
  busy,
  envSet,
  onCommit,
}: {
  role: Role
  /** The service it is asked of, whose mark a model of no known maker wears. */
  providerId: string | null
  /** What the field is called to a screen reader. */
  label: string
  value: string
  options: ModelOption[]
  busy: boolean
  // KOTHAI_AI_<ROLE>_MODEL wins over a saved name (remote-singleton.ts's
  // withEnvModels), so an editable field would take a name nothing uses.
  // The env model's name, or absent.
  envSet?: string
  onCommit: (v: string) => void
}) {
  const [draft, setDraft] = useState(value)
  const [open, setOpen] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [active, setActive] = useState(0)
  useEffect(() => setDraft(value), [value])

  const ids = options.map(o => o.key)
  const { matched, rest } = relevantModels(role, ids)
  const pool = showAll ? [...matched, ...rest] : matched
  // Typing filters; an exact match should not collapse the list to one row the
  // user then cannot escape, so a draft equal to the value shows everything.
  const q = draft.trim().toLowerCase()
  const shown = q && q !== value.toLowerCase() ? pool.filter(id => id.toLowerCase().includes(q)) : pool

  const commit = (id: string) => {
    setDraft(id)
    setOpen(false)
    if (id !== value) onCommit(id)
  }

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return setOpen(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive(i => (shown.length ? (i + step + shown.length) % shown.length : 0))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (open && shown[active]) return commit(shown[active])
      return commit(draft.trim())
    }
    // Not gated on `open`: <Popover> sees Escape first (a capture listener on
    // document) and closes the list, and React re-renders before the key
    // reaches this field — so a check for an open list found it already shut
    // and left the half-typed draft in place, to be committed on blur.
    if (e.key === 'Escape') {
      setOpen(false)
      setDraft(value)
    }
  }

  if (envSet) {
    return (
      <div className="remote-model">
        <div className="remote-model-box">
          <Icon name={modelMark(envSet, providerId)} size={18} />
          <Input compact readOnly className="remote-model-input mono" aria-label={`${role} model`} value={envSet} />
        </div>
        <div className="remote-model-desc">
          Set by <code>{`KOTHAI_AI_${role.toUpperCase()}_MODEL`}</code>
        </div>
      </div>
    )
  }

  return (
    <div className="remote-model">
      {/* An outside press closes the list (<Popover> owns that now): without
          it the list survived a click on the next field, and two were open. */}
      <Popover
        open={open && Boolean(ids.length)}
        onOpenChange={setOpen}
        anchor={
          <div className="remote-model-box">
            {value && <Icon name={modelMark(value, providerId)} size={18} />}
            <Input
              compact
              className="remote-model-input mono"
              value={draft}
              disabled={busy}
              role="combobox"
              aria-label={label}
              aria-expanded={open}
              aria-controls={`models-${role}`}
              placeholder={ROLE_PLACEHOLDER[role]}
              onChange={e => {
                setDraft(e.target.value)
                setOpen(true)
                setActive(0)
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={onKey}
              onBlur={() => {
                if (!open && draft.trim() !== value) onCommit(draft.trim())
              }}
            />
            <Button
              size="icon"
              tone="ghost"
              type="button"
              disabled={busy || !ids.length}
              aria-label={open ? 'Hide models' : 'Show models'}
              onClick={() => setOpen(o => !o)}
            >
              <Icon name="chevron" size={14} />
            </Button>
          </div>
        }
      >
        <ul className="remote-model-list" id={`models-${role}`} role="listbox">
          {shown.map((id, i) => (
            <li key={id}>
              <button
                type="button"
                role="option"
                aria-selected={id === value}
                className={`menu-item remote-model-opt mono${i === active ? ' active' : ''}${id === value ? ' picked' : ''}`}
                onMouseEnter={() => setActive(i)}
                // mousedown, not click: the input's blur would otherwise fire
                // first and close the list out from under the click.
                onMouseDown={e => {
                  e.preventDefault()
                  commit(id)
                }}
              >
                <Icon name={modelMark(id, providerId)} size={14} />
                {id}
              </button>
            </li>
          ))}
          {!shown.length && <li className="menu-empty">No match. Type the name and press Enter.</li>}
          {Boolean(rest.length) && !showAll && (
            <li>
              <button
                type="button"
                className="menu-item remote-model-more"
                onMouseDown={e => {
                  e.preventDefault()
                  setShowAll(true)
                }}
              >
                Show {rest.length} more this endpoint serves
              </button>
            </li>
          )}
        </ul>
      </Popover>

      {!ids.length && <div className="remote-model-desc">It gave no list of models. Type the name.</div>}
    </div>
  )
}
