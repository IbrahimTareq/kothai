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
      <Wordmark />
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

// The name in the logo's own letters, reading upwards. They are Monument, a
// licensed face the app does not ship, so these are the outlines from
// public/logo.svg, already turned on their side.
function Wordmark() {
  return (
    <svg className="rail-word" width="18" height="92" viewBox="0 0 188 965" role="img" aria-label="Kothai">
      <path
        fill="currentColor"
        d="M185 965L0 965L0 929L114 929L50 821L50 758L105 850L185 758L185 809L124 879L153 929L185 929ZM187 681C187 700 185 716 180 730C176 744 168 755 158 763C147 771 134 775 117 775C101 775 87 771 77 763C67 755 59 744 55 730C50 716 47 700 47 681C47 662 50 646 55 632C59 618 67 607 77 599C87 591 101 587 117 587C134 587 147 591 158 599C168 607 176 618 180 632C185 646 187 662 187 681ZM158 681C158 661 155 646 149 636C143 627 133 622 117 622C102 622 92 627 86 636C80 646 77 661 77 681C77 701 80 716 86 725C92 735 102 740 117 740C133 740 143 735 149 725C155 716 158 701 158 681ZM187 495C187 506 186 516 183 524C180 533 175 539 169 544C162 549 154 551 144 551L79 551L79 589L50 589L50 551L20 551L9 516L50 516L50 449L79 449L79 516L121 516C131 516 139 515 144 513C150 512 153 509 155 504C157 500 158 493 158 484C158 480 158 476 158 473C158 470 158 466 157 462C157 459 157 454 156 449L184 449C185 455 186 463 187 470C187 478 187 486 187 495ZM185 436L0 436L0 400L75 400C67 390 60 378 55 364C50 350 47 335 47 318C47 308 48 299 50 291C52 282 56 275 61 268C65 261 72 256 80 252C88 248 99 246 111 246L185 247L185 282L124 282C114 282 106 283 99 286C92 289 86 293 83 300C79 306 78 315 78 327C78 337 79 346 82 356C85 366 89 375 94 382C98 390 103 396 109 400L185 400ZM187 172C187 193 184 208 177 219C171 230 159 235 144 235C135 235 128 233 122 229C116 224 111 218 107 211C104 203 101 194 99 184C98 175 97 164 97 153C97 141 98 129 100 118C102 106 105 96 108 86C101 86 95 88 91 92C87 96 84 101 82 107C80 113 78 120 78 126C77 132 77 138 77 142C77 151 77 161 79 173C80 184 83 197 87 211L62 224C57 210 54 196 51 183C49 169 47 155 47 141C47 122 50 105 54 92C58 79 66 68 76 61C86 54 99 51 116 51L185 51L185 86L168 86C174 98 178 112 182 126C186 140 187 155 187 172ZM161 162C161 155 160 147 158 138C157 129 155 120 152 111C150 102 147 94 144 86L132 86C129 94 127 103 125 113C123 124 122 136 122 150C122 165 124 177 127 186C130 195 136 200 143 200C149 200 153 198 155 195C158 192 159 188 160 182C160 177 161 170 161 162ZM34 35L0 35L0 0L34 0ZM185 35L50 35L50 0L185 0Z"
      />
    </svg>
  )
}
