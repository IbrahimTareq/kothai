import { useColorScheme } from 'react-native'

// Kothai's own colours, from apps/web/styles/base/tokens.css: change one there,
// change it here. Opacity makes the greys, so ink keeps its warmth on the paper.
const light = {
  bg: '#f6f5f1',
  raise: '#ffffff',
  ink: '#111111',
  dim: 'rgba(17,17,17,0.86)',
  mute: 'rgba(17,17,17,0.66)',
  line: 'rgba(17,17,17,0.14)',
  line2: 'rgba(17,17,17,0.09)',
  panel: 'rgba(17,17,17,0.05)',
  highlight: 'rgba(17,17,17,0.10)',
  accent: '#111111',
  onAccent: '#ffffff',
  danger: '#b42318',
  ok: '#15803d',
}
export type Colors = typeof light
const dark: Colors = {
  bg: '#000000',
  raise: '#0a0a0a',
  ink: '#ffffff',
  dim: 'rgba(255,255,255,0.88)',
  mute: 'rgba(255,255,255,0.60)',
  line: 'rgba(255,255,255,0.14)',
  line2: 'rgba(255,255,255,0.09)',
  panel: 'rgba(255,255,255,0.07)',
  highlight: 'rgba(255,255,255,0.16)',
  accent: '#ffffff',
  onAccent: '#000000',
  danger: '#f87171',
  ok: '#8fe3b0',
}

export const useDark = () => useColorScheme() === 'dark'
export const useColors = () => (useDark() ? dark : light)

export const fonts = { regular: 'Geist_400Regular', medium: 'Geist_500Medium', mono: 'GeistMono_400Regular' }
export const radius = { tile: 4, card: 12, composer: 26, pill: 999 }
// The side margin of every screen.
export const PAGE = 16
