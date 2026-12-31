import * as ToggleGroup from '@radix-ui/react-toggle-group'
import type { CSSProperties, ReactNode } from 'react'

// Pick exactly one of a few, on a toolbar or a settings row. Five of these
// were drawn by hand, in two boxes (.seg and the residency picker's flush,
// hairline-split one) and four accessibility patterns: aria-pressed, tabs, a
// radiogroup whose buttons never said which was checked, and nothing at all.
// Radix makes every one a radiogroup with arrow-key movement.
//
// A title is the accessible name as well as the tooltip, since an icon-only
// option has no text of its own.
//
// tiles is for options that are pictures over words, with the ring round the
// picture: first run's example links. Each keeps its own shape, ratio (width over
// height), and a row of them comes out one height.
type Option<T> = { value: T; label: ReactNode; title?: string; ratio?: number }

export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  disabled,
  tiles,
  className,
}: {
  label: string
  value: T
  onChange: (value: T) => void
  options: Option<T>[]
  disabled?: boolean
  tiles?: boolean
  className?: string
}) {
  return (
    <ToggleGroup.Root
      type="single"
      className={['seg', tiles && 'seg--tiles', className].filter(Boolean).join(' ')}
      aria-label={label}
      value={value}
      // Radix lets a click on the chosen option clear it, reporting ''. These
      // controls always hold a choice, so that click changes nothing.
      onValueChange={v => v && onChange(v as T)}
      disabled={disabled}
    >
      {options.map(o => (
        <ToggleGroup.Item
          key={o.value}
          value={o.value}
          className="seg-btn"
          title={o.title}
          aria-label={o.title}
          style={o.ratio ? ({ '--ratio': o.ratio } as CSSProperties) : undefined}
        >
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  )
}
