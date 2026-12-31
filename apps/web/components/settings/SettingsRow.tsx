// The primitives the settings surface is built from, lifted out of
// Settings.tsx so per-section components (see ImportSection.tsx) can use them
// without importing the view that renders them.
import type { DetailsHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { Tooltip } from '../../ui/Tooltip'
import { Icon } from '../icons'

// What a row is for, behind an ⓘ beside its title, so its sentence is left to say
// how things stand.
const Tip = ({ title, tip }: { title: string; tip: string }) => (
  <Tooltip press label={title} detail={tip}>
    <Button type="button" size="icon" tone="ghost" className="settings-tip" aria-label={`About ${title}`}>
      <Icon name="info" size={14} />
    </Button>
  </Tooltip>
)

// One row of a settings list: a title and a sentence on the left, its control on
// the right. `children` renders beneath, where confirmation steps and results
// expand in place. What a row is set to now is its sentence, not a line under
// it: three sizes of text to a row was most of the noise on this surface.
export function SettingsRow({
  title,
  icon,
  tip,
  desc,
  action,
  children,
  ...rest
}: {
  title: string
  icon?: ReactNode
  tip?: string
  desc?: ReactNode
  action?: ReactNode
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className="settings-row" {...rest}>
      <div className="settings-row-head">
        {icon && <span className="settings-row-icon">{icon}</span>}
        <div className="settings-row-main">
          <div className="settings-row-title">
            {title}
            {tip && <Tip title={title} tip={tip} />}
          </div>
          {desc && <div className="settings-row-desc">{desc}</div>}
        </div>
        {action && <div className="settings-row-action">{action}</div>}
      </div>
      {children}
    </div>
  )
}

// A row that only opens: the whole line is the target and a chevron says so. A
// button is for a row that does something. Import was six identical outlined
// "Import…" buttons, none of which imported anything.
export function SettingsFold({
  title,
  icon,
  tip,
  desc,
  children,
  ...rest
}: {
  title: string
  icon?: ReactNode
  tip?: string
  desc: ReactNode
  children: ReactNode
} & DetailsHTMLAttributes<HTMLDetailsElement>) {
  return (
    <details className="settings-row settings-fold" {...rest}>
      <summary className="settings-row-head">
        {icon && <span className="settings-row-icon">{icon}</span>}
        <div className="settings-row-main">
          <div className="settings-row-title">
            {title}
            {tip && <Tip title={title} tip={tip} />}
          </div>
          <div className="settings-row-desc">{desc}</div>
        </div>
        <span className="settings-fold-mark">
          <Icon name="chevron" size={16} />
        </span>
      </summary>
      {children}
    </details>
  )
}

// How a settings row reports the outcome of something it just did.
//
// This markup was written out eleven times across five files — every row that
// finishes a job ends with the same wrapper, the same pair of classes and the
// same two ARIA attributes. Those attributes are the reason this is a
// component rather than a convention: role="status" + aria-live="polite" is
// what makes the outcome reach a screen reader at all, and a hand-copied block
// that omits them looks perfectly correct on screen. There is now one place
// that cannot forget them.
//
// The classes used to be .import-result / .import-error, named for the first
// row that needed them and then borrowed by re-tag, erase and
// model files — three features whose results are not imports. Renamed to
// .row-result / .row-error now that exactly one file refers to them.
export function RowStatus({ tone = 'ok', children }: { tone?: 'ok' | 'error'; children: ReactNode }) {
  return (
    <div className="settings-row-extra">
      <div className={tone === 'error' ? 'row-error' : 'row-result'} role="status" aria-live="polite">
        {children}
      </div>
    </div>
  )
}
