// Light, dark, or as the phone is. Kept in a file of the app's own: it is about
// this phone and not the library, so it stays when the phone disconnects.
import { File, Paths } from 'expo-file-system'
import { Appearance } from 'react-native'

export const THEMES = ['auto', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

const kept = () => new File(Paths.document, 'theme')

export function theme(): Theme {
  const file = kept()
  const said = file.exists ? file.textSync() : ''
  return THEMES.find(t => t === said) ?? 'auto'
}

export function setTheme(next: Theme) {
  kept().write(next)
  Appearance.setColorScheme(next)
}
