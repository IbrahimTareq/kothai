// The async clipboard needs a secure origin and an ungranted permission that
// some contexts simply refuse. Falling back to the old selection-based copy is
// the difference between a button that works and one that silently does
// nothing, which is how this first shipped.
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    /* try the fallback */
  }
  // Hands over the text itself rather than trusting the selection: an open
  // dialog or menu takes focus back from the box below, and the copy then took
  // nothing while still reporting success.
  const give = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', text)
    e.preventDefault()
  }
  document.addEventListener('copy', give, true)
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  } finally {
    document.removeEventListener('copy', give, true)
  }
}
