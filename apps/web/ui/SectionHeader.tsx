import type { ReactNode } from 'react'

// A section of a page: a real heading, 22px over a hairline
// (docs/design-system.md). Ask's recent chats and the board's "Similar in
// meaning". Ask quiets its own to a label (.recent .recent-h in core.css).
export function SectionHeader({ children }: { children: ReactNode }) {
  return <h2 className="recent-h">{children}</h2>
}
