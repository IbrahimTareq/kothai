// Icon set (minimal line glyphs) + the category registry.
//
// The glyphs marked `lucide:` below are Lucide's (https://lucide.dev, ISC). Their path data is inlined
// rather than pulled from lucide-react so the whole set stays one <Icon
// name="…"> component with no second icon system beside it — Lucide's own SVG
// attributes (24x24, no fill, currentColor stroke, round caps and joins) are
// already exactly what `p` below sets, so they drop straight in and take the
// app's lighter default stroke weight.
import type { ReactElement, SVGProps } from 'react'
import brands from './brands.json' with { type: 'json' }

interface IconProps {
  name: string
  size?: number
  stroke?: number
}

// The site a button opens, by its brand's name after "open-": Icon Monks' regular
// weight, on its 256 grid (https://www.iconmonks.co, MIT, © 2026 Design Monks),
// as the phone draws it (apps/mobile/src/ui/Icon.tsx). The small badges on cards
// keep the solid logos below: an outline this thin fades at 13px over a picture.
// The strokes, then what is filled.
const OPENS: Record<string, [string, string?]> = {
  'open-github': [
    'M104 216V182C70.05 177.37 52.88 155.9 53 122 52.88 104.39 57.17 91.51 66 83L70 40 109 61H152L190 40 195 83C203.12 91.51 207.42 104.39 207 122 207.42 155.9 190.25 177.37 156 182V216ZM104 199C78.63 203.12 70.05 173.07 49 173',
  ],
  'open-x': ['M40 40 96 40 216 216 160 216ZM208 40 158 95M48 216 98 161'],
  'open-youtube': [
    'M72 60H184a40 40 0 0 1 40 40v56a40 40 0 0 1-40 40H72a40 40 0 0 1-40-40V100a40 40 0 0 1 40-40ZM108 96 164 128 108 160Z',
  ],
  'open-reddit': [
    'M48 158a80 60 0 1 0 160 0a80 60 0 1 0-160 0M57 131A18 18 0 1 1 81 109M199 131A18 18 0 1 0 175 109M128 98 140 58 160 56M160 54a16 16 0 1 0 32 0a16 16 0 1 0-32 0M100 182A48 48 0 0 0 156 182',
    'M86 150a14 14 0 1 0 28 0a14 14 0 1 0-28 0M142 150a14 14 0 1 0 28 0a14 14 0 1 0-28 0',
  ],
  'open-instagram': [
    'M88 40h80a48 48 0 0 1 48 48v80a48 48 0 0 1-48 48H88a48 48 0 0 1-48-48V88a48 48 0 0 1 48-48ZM88 128a40 40 0 1 0 80 0a40 40 0 1 0-80 0',
    'M162 80a14 14 0 1 0 28 0a14 14 0 1 0-28 0',
  ],
  'open-tiktok': [
    'M124 36H164C164 68 188 88 212 88V128C192 128 176 122 164 112V156A64 64 0 1 1 100 92V132A24 24 0 1 0 124 156Z',
  ],
}

// More of Lucide's, each as one path, its boxes and circles written out as strokes.
const LINES: Record<string, string> = {
  key: 'm2 21 9.6-9.6M7.5 15.5l2.3 2.3a1 1 0 0 1 0 1.4l-2.1 2.1a1 1 0 0 1-1.4 0L4 19M10 7.5a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0',
  person: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM12 18h.01',
  import: 'M12 3v12M8 11l4 4 4-4M8 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4',
  download: 'M12 15V3M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5',
  disk: 'M10 16h.01M6 16h.01M21.946 12.013H2.054M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  clock: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M12 6v6l4 2',
  archive:
    'M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4',
  erase:
    'M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21M5.082 11.09l8.828 8.828',
  bookmark:
    'M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z',
}

// Brands' own marks, filled, on the 24 grid. The AI services are named by their
// id in the server's catalogue (apps/server/ai/endpoints.ts). All are Simple Icons'
// (https://simpleicons.org, CC0); OpenAI's and Pocket's are from its v15, the last to have them.
const BRANDS: Record<string, string> = brands

export function Icon({ name, size = 18, stroke = 1.6 }: IconProps): ReactElement | null {
  const p: SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: stroke,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    // Every glyph here is decorative — the accessible name lives on whatever
    // labels or wraps the icon (button aria-label, visible text, etc.), never
    // on the glyph itself. Hide it from assistive tech instead of adding a
    // <title> to each of the ~40 cases below.
    'aria-hidden': true,
    focusable: false,
  }
  switch (name) {
    case 'core':
      return (
        <svg {...p} aria-hidden="true">
          <circle cx="12" cy="12" r="7" />
          <path d="M12 5a7 9 0 0 0 0 14M12 5a7 9 0 0 1 0 14M5 12h14" />
        </svg>
      )
    // lucide: layout-dashboard
    case 'all':
      return (
        <svg {...p} aria-hidden="true">
          <rect width="7" height="9" x="3" y="3" rx="1" />
          <rect width="7" height="5" x="14" y="3" rx="1" />
          <rect width="7" height="9" x="14" y="12" rx="1" />
          <rect width="7" height="5" x="3" y="16" rx="1" />
        </svg>
      )
    case 'link':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M9.5 14.5l5-5" />
          <path d="M8 11l-2 2a3.5 3.5 0 0 0 5 5l2-2" />
          <path d="M16 13l2-2a3.5 3.5 0 0 0-5-5l-2 2" />
        </svg>
      )
    case 'image':
      return (
        <svg {...p} aria-hidden="true">
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
          <circle cx="9" cy="10" r="1.6" />
          <path d="M5 18l4.5-4.5 3 3L17 12l3 3" />
        </svg>
      )
    case 'video':
      return (
        <svg {...p} aria-hidden="true">
          <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
          <path d="M10.5 9.5l4 2.5-4 2.5z" fill="currentColor" stroke="none" />
        </svg>
      )
    // lucide: audio-lines
    case 'audio':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3" />
        </svg>
      )
    // open book — the source mark on a link tile that has no platform behind it
    case 'article':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M12 7.2C10.4 6.1 8.4 5.5 6 5.5H3.5v12H6c2.4 0 4.4.6 6 1.7 1.6-1.1 3.6-1.7 6-1.7h2.5v-12H18c-2.4 0-4.4.6-6 1.7z" />
          <path d="M12 7.2v12" />
        </svg>
      )
    // lucide: message-square-text
    case 'ask':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" />
          <path d="M7 11h10" />
          <path d="M7 15h6" />
          <path d="M7 7h8" />
        </svg>
      )
    // grid density selectors — filled square-grid, denser left→right (4 / 6 / 8)
    case 'grid4':
      return (
        <svg {...p} aria-hidden="true">
          <rect x="4.0" y="4.0" width="6.4" height="6.4" rx="1.6" fill="currentColor" stroke="none" />
          <rect x="13.6" y="4.0" width="6.4" height="6.4" rx="1.6" fill="currentColor" stroke="none" />
          <rect x="4.0" y="13.6" width="6.4" height="6.4" rx="1.6" fill="currentColor" stroke="none" />
          <rect x="13.6" y="13.6" width="6.4" height="6.4" rx="1.6" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'grid6':
      return (
        <svg {...p} aria-hidden="true">
          <rect x="4.0" y="4.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
          <rect x="10.0" y="4.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
          <rect x="16.0" y="4.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
          <rect x="4.0" y="10.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
          <rect x="10.0" y="10.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
          <rect x="16.0" y="10.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
          <rect x="4.0" y="16.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
          <rect x="10.0" y="16.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
          <rect x="16.0" y="16.0" width="4.0" height="4.0" rx="1.0" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'grid8':
      return (
        <svg {...p} aria-hidden="true">
          <rect x="4.1" y="4.1" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="8.4" y="4.1" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="12.7" y="4.1" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="17.0" y="4.1" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="4.1" y="8.4" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="8.4" y="8.4" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="12.7" y="8.4" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="17.0" y="8.4" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="4.1" y="12.7" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="8.4" y="12.7" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="12.7" y="12.7" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="17.0" y="12.7" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="4.1" y="17.0" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="8.4" y="17.0" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="12.7" y="17.0" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
          <rect x="17.0" y="17.0" width="2.9" height="2.9" rx="0.7" fill="currentColor" stroke="none" />
        </svg>
      )
    // lucide: arrow-up. Both composers' send: Ask's wore the nav's own chat
    // bubble, so the button that sends looked like the one that opens the page.
    case 'send':
      return (
        <svg {...p} aria-hidden="true">
          <path d="m5 12 7-7 7 7" />
          <path d="M12 19V5" />
        </svg>
      )
    // lucide: history
    case 'history':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7v5l4 2" />
        </svg>
      )
    // lucide: square-pen. Not a plus: Capture is the plus, and on a phone the
    // two would be on screen together.
    case 'compose':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
          <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
        </svg>
      )
    // lucide: plus
    case 'plus':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M5 12h14" />
          <path d="M12 5v14" />
        </svg>
      )
    // single stroke on purpose — the capture button draws it with a
    // dash-offset sweep, which needs one continuous path (see card.css)
    case 'check':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 8" />
        </svg>
      )
    case 'play':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M8 6l11 6-11 6z" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'external':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M14 5h5v5M19 5l-8 8M11 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5" />
        </svg>
      )
    // filled square — the composer's send button becomes this while an answer
    // is in flight, the way a transport control does
    case 'stop':
      return (
        <svg {...p} aria-hidden="true">
          <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'info':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v5M12 8h.01" />
        </svg>
      )
    case 'usage':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M5 20v-6M12 20V5M19 20v-10" />
        </svg>
      )
    case 'copy':
      return (
        <svg {...p} aria-hidden="true">
          <rect x="8" y="8" width="11" height="11" rx="2" />
          <path d="M5 15V6a1 1 0 0 1 1-1h9" />
        </svg>
      )
    case 'search':
      return (
        <svg {...p} aria-hidden="true">
          <circle cx="11" cy="11" r="6" />
          <path d="M20 20l-4-4" />
        </svg>
      )
    case 'spark':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M12 4l1.6 5.4L19 11l-5.4 1.6L12 18l-1.6-5.4L5 11l5.4-1.6z" />
        </svg>
      )
    // The Spaces destination. Deliberately NOT the same glyph as 'spark' above:
    // that one is the smart-space marker, shown at 11px on a tile corner and on
    // rule-driven rows, where it means "fills itself" rather than "spaces".
    // lucide: playing-cards-fan
    case 'spaces':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M12.65 7.65a2 2 0 012.629-1.046l5.51 2.374a2 2 0 011.046 2.628l-3.957 9.184a2 2 0 01-2.628 1.046l-5.51-2.374a2 2 0 01-1.046-2.628z" />
          <path d="M18 7.777V4a2 2 0 00-2-2h-6a2 2 0 00-2 2v10a2 2 0 001.137 1.805" />
          <path d="m8 4.389-4.364.809a2 2 0 00-1.602 2.33l1.822 9.833a2 2 0 002.331 1.602l2.542-.47" />
        </svg>
      )
    // a pile of cards, the top one kept
    case 'declutter':
      return (
        <svg {...p} aria-hidden="true">
          <rect x="3" y="9" width="18" height="12" rx="2" />
          <path d="M5.5 5.75h13M8 2.5h8" />
          <path d="M8.75 15.25l2.25 2.25 4.25-4.5" />
        </svg>
      )
    case 'trash':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13" />
        </svg>
      )
    case 'retag':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M4 12a8 8 0 0 1 13.66-5.66L20 8M20 4v4h-4" />
          <path d="M20 12a8 8 0 0 1-13.66 5.66L4 16M4 20v-4h4" />
        </svg>
      )
    case 'expand':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
        </svg>
      )
    case 'close':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      )
    case 'edit':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M4 20h4L19 9l-4-4L4 16v4z" />
          <path d="M14 6l4 4" />
        </svg>
      )
    case 'chevron':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      )
    case 'more':
      return (
        <svg {...p} aria-hidden="true">
          <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'settings':
      return (
        <svg {...p} aria-hidden="true">
          <path d="M18.86 10.16 L21.26 10.37 L21.26 13.63 L18.86 13.84 L18.15 15.55 L19.7 17.39 L17.39 19.7 L15.55 18.15 L13.84 18.86 L13.63 21.26 L10.37 21.26 L10.16 18.86 L8.45 18.15 L6.61 19.7 L4.3 17.39 L5.85 15.55 L5.14 13.84 L2.74 13.63 L2.74 10.37 L5.14 10.16 L5.85 8.45 L4.3 6.61 L6.61 4.3 L8.45 5.85 L10.16 5.14 L10.37 2.74 L13.63 2.74 L13.84 5.14 L15.55 5.85 L17.39 4.3 L19.7 6.61 L18.15 8.45 Z" />
          <circle cx="12" cy="12" r="3.1" />
        </svg>
      )
    // sun glyph — used by the light/dark mode toggle
    case 'theme':
      return (
        <svg {...p} aria-hidden="true">
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8" />
        </svg>
      )
    // generic globe for the catch-all "Web" source (matches the line-icon style)
    case 'web':
      return (
        <svg {...p} aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3c2.5 2.4 3.9 5.6 4 9-.1 3.4-1.5 6.6-4 9-2.5-2.4-3.9-5.6-4-9 .1-3.4 1.5-6.6 4-9z" />
        </svg>
      )
    default:
      if (LINES[name])
        return (
          <svg {...p} aria-hidden="true">
            <path d={LINES[name]} />
          </svg>
        )
      if (BRANDS[name])
        return (
          <svg {...p} aria-hidden="true" fill="currentColor" stroke="none">
            <path d={BRANDS[name]} />
          </svg>
        )
      return OPENS[name] ? (
        <svg {...p} aria-hidden="true" viewBox="0 0 256 256" strokeWidth={16}>
          <path d={OPENS[name][0]} />
          <path d={OPENS[name][1]} fill="currentColor" stroke="none" />
        </svg>
      ) : null
  }
}
