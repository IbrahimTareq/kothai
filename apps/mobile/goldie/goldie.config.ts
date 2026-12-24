/**
 * Goldie: the App Store and Google Play screenshots, taken from the sample library
 * in store/. How to run it is in README.md, "Screenshots". The builds go in
 * goldie/builds/ and the pictures come out in goldie/out/, both ignored by git;
 * scripts/sync-store-assets.sh copies them to where fastlane looks.
 *
 * Goldie installs the app once per device and runs the flows in .argent/flows in
 * order without clearing it, so the first one connects and the others start connected.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BUILDS = path.join(APP_ROOT, 'goldie/builds')
const GEIST = path.join(APP_ROOT, 'node_modules/@expo-google-fonts/geist')

// Untyped: GoldieConfig's type is in the goldie package, which npx fetches and
// this app does not depend on.
const config = {
  appRoot: APP_ROOT,
  appPath: path.join(BUILDS, 'Kothai.app'),
  bundleId: 'app.kothai.mobile',
  android: { appPath: path.join(BUILDS, 'kothai.apk'), applicationId: 'app.kothai.mobile' },

  devices: ['iphone-6.9', 'pixel-10-pro'],
  locales: ['en-US'],
  appearance: 'light',
  frame: { variant: '17-pro-silver' },

  // The light colours of src/theme/index.ts. `mute` is written solid: it is ink at
  // 66% over the paper.
  theme: {
    background: '#f6f5f1',
    headlineColor: '#111111',
    subheadColor: '#5f5f5d',
    fontFamily: 'Geist',
    fontFiles: [
      {
        family: 'Geist',
        files: {
          400: path.join(GEIST, '400Regular/Geist_400Regular.ttf'),
          700: path.join(GEIST, '500Medium/Geist_500Medium.ttf'),
        },
      },
    ],
    layout: 'classic',
    // Not optional, whatever Goldie's types say: without them it drew no phone at all.
    copyHeightRatio: 0.24,
    deviceWidthRatio: 0.84,
  },

  // Only for the store page Goldie's studio draws.
  store: {
    name: 'Kothai',
    subtitle: { 'en-US': 'Save now. Remember later.' },
    developer: 'Kothai',
    category: 'Productivity',
    ageRating: '4+',
    price: 'Free',
  },

  scenes: [
    {
      kind: 'screenshot',
      id: 'everything',
      flow: 'store-01-everything',
      headline: { 'en-US': 'Save now.\nRemember later.' },
    },
    { kind: 'screenshot', id: 'item', flow: 'store-02-item', headline: { 'en-US': 'Read it later, for real' } },
    { kind: 'screenshot', id: 'spaces', flow: 'store-03-spaces', headline: { 'en-US': 'Sort it your way' } },
    { kind: 'screenshot', id: 'ask', flow: 'store-04-ask', headline: { 'en-US': 'Ask what you saved' } },
  ],
}

export default config
