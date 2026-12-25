// Capture.tsx — Kothai's global quick-capture modal. Owns its own input state so
// it's fully decoupled from the Ask composer; calls onSave to persist, and closes
// on success, Esc, or backdrop click. Success is confirmed by the capture button
// underneath (App.tsx's `captured`), so this reports failure — inline, over the
// input the user still has to retry from — and a file saved while typed text
// keeps the box open.
import { useRef, useState } from 'react'
import { Icon } from './icons'
import { CAT } from '../domain/categories'
import { captureKind, detectType, enterSaves } from '../domain/detect'
import type { ItemType } from '@kothai/api'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Tooltip } from '../ui/Tooltip'

interface CaptureModalProps {
  onClose: () => void
  // Resolves to null on success, or the failure message to show inline.
  onSave: (input: string | File) => Promise<string | null>
}

export function CaptureModal({ onClose, onSave }: CaptureModalProps) {
  const [text, setText] = useState('')
  const [closing, setClosing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)

  // A lone link is a link (detectType applies the server's own test, so it is
  // exactly what the server takes as one) and any other text a note. Only
  // blank input cannot be saved.
  const kind = captureKind(text)
  const chip: ItemType | null = kind === 'link' ? (detectType(text)?.type ?? 'link') : kind

  // Play the exit animation, then unmount. Matches the .16s cap-out CSS duration.
  const close = () => {
    setClosing(true)
    window.setTimeout(onClose, 160)
  }

  const save = async (input: string | File = text.trim()) => {
    if ((!kind && typeof input === 'string') || saving) return
    setSaving(true)
    setError(null)
    setSaved(null)
    const err = await onSave(input)
    setSaving(false)
    if (err)
      setError(err) // on failure, keep the modal + input so nothing is lost
    else if (typeof input === 'string' || !text.trim()) close()
    // A file saved beside typed text leaves the text to be saved too, so the
    // box stays open, and says so: with no word, the file looked unsaved and
    // was picked again. Focus goes back to the text: the picker, disabled
    // while saving, had dropped it on the page.
    else {
      setSaved(input.name)
      taRef.current?.focus()
    }
  }

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && enterSaves(text, e)) {
      e.preventDefault()
      save()
    }
  }

  return (
    // Escape and an outside press ask <Dialog> to close; close() plays the exit
    // animation first and unmounts after it.
    <Dialog
      title="Capture"
      initialFocus={taRef}
      onClose={close}
      overlayClassName={`cap-overlay${closing ? ' closing' : ''}`}
      className="cap-modal"
    >
      <div className="input-shell">
        <textarea
          ref={taRef}
          rows={1}
          value={text}
          aria-label="Link or note to save"
          placeholder="Paste a link or write a note…"
          aria-invalid={!!error}
          aria-describedby={error ? 'cap-error' : undefined}
          onChange={e => {
            setText(e.target.value)
            if (error) setError(null)
          }}
          onKeyDown={onKey}
        />
        {chip && (
          <span className="detect-chip">
            <Icon name={CAT[chip].glyph} size={12} /> {CAT[chip].label.replace(/s$/, '')}
          </span>
        )}
        {/* Named as Ask's is: it is icon-only, and had no name at all, so a
              screen reader announced a bare "button". */}
        <Tooltip label="Save">
          <Button
            size="icon"
            tone="solid"
            className="send-btn"
            aria-label="Save"
            disabled={!kind || saving}
            onClick={() => save()}
          >
            <Icon name="send" size={18} />
          </Button>
        </Tooltip>
      </div>
      {error && (
        <div className="cap-error" id="cap-error" role="alert">
          {error}
        </div>
      )}
      {saved && (
        <div className="cap-saved" role="status">
          Saved {saved}
        </div>
      )}
      {/* A label round a hidden input, as Settings' import picker is: the
          picker opens from the label, and Button gives it the button's box. */}
      <Button asChild size="xs" tone="ghost" className="cap-file" aria-disabled={saving}>
        <label>
          <Icon name="plus" size={12} /> Add a file
          <input
            className="sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/ogg"
            disabled={saving}
            onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = '' // the same file can be picked again after a failure
              if (file) save(file)
            }}
          />
        </label>
      </Button>
    </Dialog>
  )
}
