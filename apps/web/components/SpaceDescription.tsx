// A space's description, under its name: what the space is for. Click it to
// edit, as the name is. With none, nothing is drawn: the space's "…" menu adds
// one, where every space without a description used to carry a standing prompt
// for it. Its own module because Space.tsx sits at its line budget.
// The paragraph is a tab stop that opens the editor on Enter or Space: it was
// click-only, so a keyboard could add a description but never change one.
import { useState } from 'react'
import { Textarea } from '../ui/Input'

interface EditorProps {
  text: string
  onSave: (text: string) => void
  onDone: () => void
}

// Mounted only while editing, so its draft always starts from the saved text.
function Editor({ text, onSave, onDone }: EditorProps) {
  const [draft, setDraft] = useState(text)
  const commit = () => {
    if (draft.trim() !== text) onSave(draft.trim())
    onDone()
  }
  return (
    <Textarea
      compact
      autoFocus
      rows={2}
      maxLength={500}
      className="coll-desc-input"
      aria-label="Space description"
      placeholder="What is this space for?"
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onKeyDown={e => {
        // Enter saves, as it does for the name; Shift+Enter is the line break.
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          commit()
        }
        if (e.key === 'Escape') onDone()
      }}
      onBlur={commit}
    />
  )
}

interface SpaceDescriptionProps {
  text?: string
  editing: boolean
  setEditing: (editing: boolean) => void
  onSave: (text: string) => void
}

export function SpaceDescription({ text = '', editing, setEditing, onSave }: SpaceDescriptionProps) {
  if (editing) return <Editor text={text} onSave={onSave} onDone={() => setEditing(false)} />
  if (!text) return null
  const start = () => setEditing(true)
  return (
    <p
      className="coll-desc"
      tabIndex={0}
      role="button"
      aria-label={`Edit description: ${text}`}
      onClick={start}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          start()
        }
      }}
    >
      {text}
    </p>
  )
}
