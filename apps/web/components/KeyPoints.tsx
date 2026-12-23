// A long read's key points, between its headline words and its saved text.
import type { ReactElement } from 'react'

export function KeyPoints({ points }: { points: string[] }): ReactElement | null {
  if (!points.length) return null
  return (
    // The list is styled as a list in running text, which is what .ai-lead is.
    <div className="ai-lead">
      <ul className="ai-list">
        {points.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ul>
    </div>
  )
}
