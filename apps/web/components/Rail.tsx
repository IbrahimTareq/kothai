// Rail.tsx — the nav rail down the left edge, which is a tab bar on a phone
// (foundation/responsive.css).
import { useRef } from 'react'
import { Icon } from './icons'
import { Tooltip } from '../ui/Tooltip'

// Which destination the phone tab bar's sliding marker sits under. -1 on
// Settings and on the filtered boards (/type/<t>, /space/<id>), where none
// of the three is current — there the marker fades out rather than parking
// under a tab that isn't the one you're on. Order matches the buttons below,
// less Declutter, which a phone's bar does not show.
const TAB_NAV = ['all', 'core', 'spaces', 'settings']

export function Rail({
  nav,
  navTab,
  theme,
  setTheme,
  navigate,
  setSearch,
  goAsk,
  toggleSettings,
}: {
  nav: string
  navTab: string
  theme: 'dark' | 'light'
  setTheme: (theme: 'dark' | 'light') => void
  navigate: (nav: string) => void
  setSearch: (search: string) => void
  goAsk: () => void
  toggleSettings: () => void
}) {
  const tabIndex = TAB_NAV.indexOf(navTab)
  // Held so the marker fades out WHERE IT IS. Feeding the bar a 0 whenever no
  // tab is current made it slide back to the first tab on its way out, which
  // is a second piece of motion saying nothing.
  const lastTab = useRef(0)
  if (tabIndex >= 0) lastTab.current = tabIndex

  return (
    <nav className="rail">
      <div className="rail-spacer"></div>
      <span className="rail-word" role="img" aria-label="Kothai" />
      <div className="rail-rule"></div>
      {/* destinations sit above the utility pair, split off by the group rule.
          On phones the active marker is a single dot that slides between
          them (see foundation/responsive.css), driven by --tab. */}
      <div
        className={`rail-group rail-tabs${tabIndex >= 0 ? ' has-active' : ''}`}
        style={{ '--tab': lastTab.current } as React.CSSProperties}
      >
        <RailButton
          label="Everything"
          icon="all"
          active={nav === 'all'}
          onClick={() => {
            navigate('all')
            setSearch('')
          }}
        />
        <RailButton label="Ask" icon="ask" active={nav === 'core'} onClick={goAsk} />
        <RailButton
          label="Spaces"
          icon="spaces"
          active={navTab === 'spaces'}
          onClick={() => {
            navigate('spaces')
            setSearch('')
          }}
        />
        <RailButton
          label="Declutter"
          icon="declutter"
          wide
          active={navTab === 'declutter'}
          onClick={() => {
            navigate('declutter')
            setSearch('')
          }}
        />
        {/* Settings is a page like those above it, so it rides the same
            marker. On phones it is the bar's fourth tab; on the desktop
            rail it is the last of the destinations, above the divider. */}
        <RailButton
          label="Settings"
          icon="settings"
          size={21}
          active={navTab === 'settings'}
          onClick={toggleSettings}
        />
      </div>
      {/* Appearance, not a destination. Hidden on phones, where the theme
          switch lives at the bottom of Settings instead. */}
      <div className="rail-group">
        <RailButton
          label={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          icon="theme"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        />
      </div>
    </nav>
  )
}

// One stop on the rail. On the desktop the icon is all it shows, so a <Tooltip> beside the rail says the word. On a phone the rail is a
// tab bar and shows the word instead of the icon (foundation/responsive.css).
// The aria-label names it either way.
function RailButton({
  label,
  icon,
  size = 20,
  wide,
  active,
  onClick,
}: {
  label: string
  icon: string
  size?: number
  /** Only on the rail: the phone's tab bar has no room for a fifth word. */
  wide?: boolean
  active?: boolean
  onClick: () => void
}) {
  return (
    <Tooltip label={label} side="right">
      <button
        className={`rail-btn${active ? ' active' : ''}${wide ? ' rail-wide' : ''}`}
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
