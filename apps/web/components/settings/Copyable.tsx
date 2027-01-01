// Something shown once, to copy: a key, a command, an invitation's link.
import { useState } from 'react'
import { writeClipboard } from '../../util/clipboard'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'

// `copy` names the button for a screen reader: a page of plain "Copy"s said
// nothing about which was which.
export function Copyable({ label, copy, value }: { label: string; copy: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="settings-row-extra keys-new">
      <Input
        readOnly
        className="settings-input mono"
        value={value}
        aria-label={label}
        onFocus={e => e.currentTarget.select()}
      />
      <Button aria-label={copy} onClick={async () => setCopied(await writeClipboard(value))}>
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  )
}
