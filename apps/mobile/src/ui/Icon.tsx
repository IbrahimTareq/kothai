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
  search: { ios: 'magnifyingglass', android: 'search' },
  more: { ios: 'ellipsis', android: 'more_horiz' },
  open: { ios: 'arrow.up.right', android: 'arrow_outward' },
  play: { ios: 'play.fill', android: 'play_arrow' },
  photo: { ios: 'photo', android: 'image' },
  link: { ios: 'link', android: 'link' },
  note: { ios: 'text.alignleft', android: 'notes' },
  pdf: { ios: 'doc.text', android: 'description' },
  article: { ios: 'doc.plaintext', android: 'article' },
  check: { ios: 'checkmark', android: 'check' },
  copy: { ios: 'doc.on.doc', android: 'content_copy' },
  send: { ios: 'arrow.up', android: 'arrow_upward' },
  scan: { ios: 'qrcode.viewfinder', android: 'qr_code_scanner' },
  stop: { ios: 'stop.fill', android: 'stop' },
  declutter: { ios: 'rectangle.stack', android: 'stacks' },
  trash: { ios: 'trash', android: 'delete' },
} as const satisfies Record<string, SymbolViewProps['name']>
export type IconName = keyof typeof ICONS

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const c = useColors()
  return (
    // Whatever holds the icon says what it is for: without this iPhone read "add, Add".
    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <SymbolView name={ICONS[name]} size={size} tintColor={color ?? c.ink} weight={{ ios: 'light', android: light }} />
    </View>
  )
}
