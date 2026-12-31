import { Image } from 'expo-image'
import { SymbolView, type SymbolViewProps } from 'expo-symbols'
import light from 'expo-symbols/androidWeights/light'
import { View } from 'react-native'
import { useColors } from '../theme'

// Apple's symbol and Google's for the same thing.
const ICONS = {
  add: { ios: 'plus', android: 'add' },
  back: { ios: 'chevron.left', android: 'arrow_back' },
  close: { ios: 'xmark', android: 'close' },
  forward: { ios: 'chevron.right', android: 'chevron_right' },
  up: { ios: 'chevron.up', android: 'keyboard_arrow_up' },
  down: { ios: 'chevron.down', android: 'keyboard_arrow_down' },
  search: { ios: 'magnifyingglass', android: 'search' },
  open: { ios: 'arrow.up.right', android: 'arrow_outward' },
  play: { ios: 'play.fill', android: 'play_arrow' },
  pause: { ios: 'pause.fill', android: 'pause' },
  photo: { ios: 'photo', android: 'image' },
  link: { ios: 'link', android: 'link' },
  web: { ios: 'globe', android: 'language' },
  filter: { ios: 'line.3.horizontal.decrease', android: 'filter_list' },
  note: { ios: 'text.alignleft', android: 'notes' },
  pdf: { ios: 'doc.text', android: 'description' },
  audio: { ios: 'waveform', android: 'graphic_eq' },
  article: { ios: 'doc.plaintext', android: 'article' },
  check: { ios: 'checkmark', android: 'check' },
  copy: { ios: 'doc.on.doc', android: 'content_copy' },
  send: { ios: 'arrow.up', android: 'arrow_upward' },
  camera: { ios: 'camera', android: 'photo_camera' },
  clip: { ios: 'paperclip', android: 'attach_file' },
  mic: { ios: 'mic', android: 'mic' },
  scan: { ios: 'qrcode.viewfinder', android: 'qr_code_scanner' },
  undo: { ios: 'arrow.uturn.backward', android: 'undo' },
  stop: { ios: 'stop.fill', android: 'stop' },
  trash: { ios: 'trash', android: 'delete' },
  spark: { ios: 'sparkles', android: 'auto_awesome' },
  import: { ios: 'square.and.arrow.down', android: 'move_to_inbox' },
  download: { ios: 'arrow.down.to.line', android: 'download' },
  disk: { ios: 'internaldrive', android: 'hard_drive' },
  key: { ios: 'key', android: 'key' },
  theme: { ios: 'circle.lefthalf.filled', android: 'contrast' },
  clock: { ios: 'clock', android: 'schedule' },
  history: { ios: 'clock.arrow.circlepath', android: 'history' },
  usage: { ios: 'chart.bar', android: 'bar_chart' },
  retag: { ios: 'tag', android: 'sell' },
  tune: { ios: 'slider.horizontal.3', android: 'tune' },
  erase: { ios: 'eraser', android: 'delete_forever' },
  privacy: { ios: 'hand.raised', android: 'shield' },
  leave: { ios: 'rectangle.portrait.and.arrow.right', android: 'logout' },
  server: { ios: 'server.rack', android: 'dns' },
} as const satisfies Record<string, SymbolViewProps['name']>

// Icon Monks' regular weight, on its 256 grid (https://www.iconmonks.co, MIT,
// © 2026 Design Monks), as neither phone's symbols have brands. By the names in
// lib/source.ts.
const DOT = 'fill="INK" stroke="none"'
const BRANDS = {
  GitHub:
    '<path d="M104 216V182C70.05 177.37 52.88 155.9 53 122 52.88 104.39 57.17 91.51 66 83L70 40 109 61H152L190 40 195 83C203.12 91.51 207.42 104.39 207 122 207.42 155.9 190.25 177.37 156 182V216Z"/><path d="M104 199C78.63 203.12 70.05 173.07 49 173"/>',
  X: '<path d="M40 40 96 40 216 216 160 216Z"/><path d="M208 40 158 95"/><path d="M48 216 98 161"/>',
  YouTube: '<rect x="32" y="60" width="192" height="136" rx="40"/><path d="M108 96 164 128 108 160Z"/>',
  Reddit: `<ellipse cx="128" cy="158" rx="80" ry="60"/><path d="M57 131A18 18 0 1 1 81 109"/><path d="M199 131A18 18 0 1 0 175 109"/><path d="M128 98 140 58 160 56"/><circle cx="176" cy="54" r="16"/><path d="M100 182A48 48 0 0 0 156 182"/><circle cx="100" cy="150" r="14" ${DOT}/><circle cx="156" cy="150" r="14" ${DOT}/>`,
  Instagram: `<rect x="40" y="40" width="176" height="176" rx="48"/><circle cx="128" cy="128" r="40"/><circle cx="176" cy="80" r="14" ${DOT}/>`,
  TikTok:
    '<path d="M124 36H164C164 68 188 88 212 88V128C192 128 176 122 164 112V156A64 64 0 1 1 100 92V132A24 24 0 1 0 124 156Z"/>',
}
export type Brand = keyof typeof BRANDS
export type IconName = keyof typeof ICONS | Brand

const isBrand = (name: IconName): name is Brand => name in BRANDS
function drawn(brand: Brand, ink: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" fill="none" stroke="${ink}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round">${BRANDS[brand].replaceAll('INK', ink)}</svg>`
  // base64, or Android's image loader refuses it.
  return `data:image/svg+xml;base64,${btoa(svg)}`
}

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const c = useColors()
  return (
    // Whatever holds the icon says what it is for: without this iPhone read "add, Add".
    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {isBrand(name) ? (
        // Its grid leaves a margin the symbols do not have.
        <Image source={drawn(name, color ?? c.ink)} style={{ width: size * 1.25, height: size * 1.25 }} />
      ) : (
        <SymbolView
          name={ICONS[name]}
          size={size}
          tintColor={color ?? c.ink}
          weight={{ ios: 'light', android: light }}
        />
      )}
    </View>
  )
}
