# Kothai for Android and iPhone

Your library on your phone: an Expo app (Expo Router, React Query, FlashList)
that shows what a Kothai server holds, and a way to save to it from any app's
share sheet.

- **Everything** searches, filters and scrolls the library; **Spaces** and
  **Ask** are the web's, without the canvas; **+** saves a link, a note or
  photos; **Settings** shows what is waiting to send, and Disconnect.
- **Connect** scans the code in Kothai on the web, Settings → Phone & keys →
  Connect a phone (`src/ui/Scanner.tsx`), or takes an address, email and
  password typed in. Scanning needs the camera and typing does not, so typing
  always works. Either way it checks the address is a Kothai this app can talk
  to (`src/lib/check.ts`), and trades the code or the password for a full key
  named after the phone and the date (`src/lib/connect.ts`). The key goes in the
  keychain or the Android Keystore; the code and the password are never kept.
  Disconnect removes the key from the server too.
- The phone's own camera reads the same code: it opens a page on the server,
  whose button opens the app (`kothai://phone`, `src/app/phone.tsx`). Any web
  page can open such a link, so it asks first and sends nothing until the tap.
  On a phone connected elsewhere, it offers to switch.
- Reading needs a connection. Saving does not: a save waits on the phone and
  goes when the server can be reached.

## Permissions

| | |
|---|---|
| Camera | Reading the code. Asked for when **Scan QR code** is tapped, never at launch |
| Local network (iPhone) | Reaching a server at home. iOS asks by itself, the first time, showing the text in `app.json`. Without it a release build has none: `expo-dev-launcher` deletes its own |
| Internet, network state (Android) | Reaching the server, and sending what waited once there is a connection. Android's WorkManager does the sending, and adds wake lock, start at boot and foreground service |
| Vibrate (Android) | The tick under a tap |

The microphone is never asked for: `expo-camera` and `expo-image-picker` would
both declare it, and `app.json` turns that off. Photos come through the system's
picker, which needs no permission. Both plugins must carry the same camera text:
`false` in the picker's deletes it from the iPhone app, and iOS opens no camera
without it.

## Where things are

| | |
|---|---|
| `src/app/` | Screens, one file each |
| `src/ui/` | Components: text, buttons, sheets, cards |
| `src/theme/` | Colours, copied from the web's `tokens.css` |
| `src/lib/` | Everything else. The files with no React in them are tested in `test/mobile/`, part of `pnpm test`; what needs the app's own packages, in `test/` here, by `npm test` |
| `modules/kothai-share/` | Saving, in native code: the outbox, the sender, the stored key, HEIC to JPEG |
| `targets/share/` | The iPhone's share extension |

The share sheets run without the app, so saving is native and written twice:
`modules/kothai-share/ios/Core/` in Swift, compiled into the app and, through
symlinks, the extension; and `modules/kothai-share/android/` in Kotlin, whose
`ShareActivity` is Android's share screen. A rule changed in one changes in the
other. Their tests:

```sh
cd modules/kothai-share && swift test
cd android && ./gradlew :kothai-share:testDebugUnitTest   # after the prebuild below
```

`.github/workflows/mobile.yml` runs both on GitHub, with a typecheck and a
bundle, whenever the app or `packages/api` changes. `react-dom` is pinned in
`package.json` to React's own version (raise them together): expo-router brings
it in, and a newer one made `npm ci` refuse to install.

A save goes only to the server it was made for. One made before connecting to
another waits, and Settings offers to send it to the new one.

On iPhone, plain http works only to local addresses (IPs and `.local` names,
`NSAllowsLocalNetworking`). Anything else needs https; on Tailscale,
`tailscale serve --bg 5173` on the server gives it an https address. Android has
no such exception to make, so there http works to any address typed with
`http://`.

Not part of the root pnpm workspace: it installs on its own with npm, and
`ios/` / `android/` are generated, never committed.

## On an Android phone

Needs Node 24, Java 17 or newer and the Android SDK (`ANDROID_HOME`). Turn on USB debugging
on the phone, plug it in, then:

```sh
cd apps/mobile
npm install
npx expo run:android --device --variant release
```

This installs the finished app: it needs no Metro and works away from the Mac.
It is signed with the debug key every Expo project shares, which is fine for
your own phone and not for a store.

For work on the app, leave out `--variant release` and run
`npx expo start --dev-client`.

## On an iPhone

Needs Node 24, Xcode and CocoaPods.

```sh
cd apps/mobile
npm install
LANG=en_US.UTF-8 npx expo prebuild --platform ios --clean   # regenerates ios/, the extension and the module's pod
npx expo run:ios                   # builds and installs the dev client
npx expo start --dev-client        # Metro
xcrun simctl launch <udid> app.kothai.mobile
```

`npx expo run:ios` builds and installs, but has exited 1 at `Simulator app did
not open fast enough` every time here, so launch the installed app with
`simctl` and start Metro yourself. CocoaPods crashes with `Unicode
Normalization not appropriate for ASCII-8BIT` when the shell has no UTF-8
locale, hence `LANG`. With more than one simulator booted, pick one:
`npx expo run:ios --device "<name or UDID>"`.

## TestFlight

Every upload needs a higher `ios.buildNumber` in `app.json` (`"1"`, `"2"`, …),
set before the prebuild: `ios/` takes it from there, for the app and the
extension alike.

```sh
cd apps/mobile
LANG=en_US.UTF-8 npx expo prebuild --platform ios --clean
open ios/Kothai.xcworkspace
```

1. In Xcode, select the Kothai project → Signing & Capabilities. Both targets,
   `Kothai` and `share`, should show **Automatically manage signing** ticked and
   team QASZKM9P47; tick it if not.
2. In the toolbar, pick scheme **Kothai** and destination **Any iOS Device
   (arm64)**.
3. **Product → Archive**.
4. In the Organizer that opens: **Distribute App** → **TestFlight & App Store**
   (some Xcode versions word it **App Store Connect** → **Upload**) →
   **Distribute**.
5. Wait for App Store Connect to finish processing (minutes to an hour), then
   install from TestFlight on the iPhone.

There is no export-compliance question to answer: the app uses only standard
HTTPS, and `app.json` says so (`ITSAppUsesNonExemptEncryption: false`).

## A scratch server

Never point the app at a real library. From the repo root:

```sh
KOTHAI_DATA_DIR=$(mktemp -d) PORT=5199 node apps/server/index.ts
```

Open the setup link it prints to make an account, then connect the app to
`http://localhost:5199` with that email and password. The iPhone simulator
reaches the Mac at `localhost`; an Android emulator does after
`adb reverse tcp:5199 tcp:5199`.

The prototype's findings (share capture, the iOS 26 share-extension bug,
streaming) are in `git show 60dde1e:apps/mobile/FINDINGS.md`.
