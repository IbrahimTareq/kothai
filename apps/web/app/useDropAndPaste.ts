// Saving files dropped anywhere on the app, or pasted while no text field has
// focus. Text is never taken: a paste into a field is that field's.
import { useEffect, useRef, useState } from 'react'

export function filesFrom(data: DataTransfer | null): File[] {
  return data ? Array.from(data.files) : []
}

const typing = (el: Element | null) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement | null)?.isContentEditable

// Answers whether files are being dragged over the app, for the "Drop to save"
// overlay. A drop target of its own (Settings' import rows) handles its drop
// first and prevents the default, and that drop is left to it.
export function useDropAndPaste(onFiles: (files: File[]) => void): boolean {
  const [dragging, setDragging] = useState(false)
  const latest = useRef(onFiles)
  latest.current = onFiles
  useEffect(() => {
    const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    // dragover rather than a count of enters and leaves: it fires on whatever
    // is under the pointer, so it also says when that is an import row.
    const over = (e: DragEvent) => {
      if (!carriesFiles(e)) return
      setDragging(!e.defaultPrevented)
      // Without it the drop never comes, and the browser opens the file in
      // place of the app.
      e.preventDefault()
    }
    // relatedTarget is null only when the pointer leaves the window.
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      setDragging(false)
      if (e.defaultPrevented || !carriesFiles(e)) return
      e.preventDefault()
      const files = filesFrom(e.dataTransfer)
      if (files.length) latest.current(files)
    }
    const paste = (e: ClipboardEvent) => {
      if (typing(document.activeElement)) return
      const files = filesFrom(e.clipboardData)
      if (!files.length) return
      e.preventDefault()
      latest.current(files)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      window.removeEventListener('paste', paste)
    }
  }, [])
  return dragging
}
