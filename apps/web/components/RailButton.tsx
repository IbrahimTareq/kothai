// RailButton.tsx — one stop on the nav rail. On the desktop the icon is all it
// shows, so a <Tooltip> beside the rail says the word. On a phone the rail is a
// tab bar and shows the word instead of the icon (foundation/responsive.css).
// The aria-label names it either way.
import { Icon } from './icons'
import { Tooltip } from '../ui/Tooltip'

export function RailButton({
  label,
  icon,
  size = 20,
  active,
  onClick,
}: {
  label: string
  icon: string
  size?: number
  active?: boolean
  onClick: () => void
}) {
  return (
    <Tooltip label={label} side="right">
      <button
        className={`rail-btn${active ? ' active' : ''}`}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        onClick={onClick}
      >
        <Icon name={icon} size={size} />
        <span className="rail-label">{label}</span>
      </button>
    </Tooltip>
  )
}
