# Kothai for iPhone

An Expo app with two screens and a share extension.

- **Connect** takes a server address, email and password, checks the address
  is a Kothai this app can talk to (`check.ts`), and trades the password for a
  save key named `iPhone · <date>` (`connect.ts`). The key goes in the keychain;
  the password is never kept.
- **Home** has a note box, the last five saves, what is still waiting to send,
  and Disconnect. Disconnect only forgets the key on this phone: remove it in
  Kothai's Settings → Keys to revoke it.
- **The share extension** (`targets/share/`, native Swift) saves links, text,
  images and PDFs from the share sheet without opening the app.

Both sides use one Swift core, `modules/kothai-share/ios/Core/`: the outbox
(kept in the app group, so a save made offline waits there), the sender, the
keychain and the HEIC-to-JPEG step. The app reaches it through the local Expo
module in `modules/kothai-share/`; the extension compiles the same files
through the symlinks in `targets/share/Core/`. Run its tests on the Mac:

```sh
cd modules/kothai-share && swift test
```

`connect.ts` is tested from the repo root (`test/mobile/connect.test.ts`, part
of `pnpm test`).

Plain http works only to local addresses (IPs and `.local` names,
`NSAllowsLocalNetworking`). Anything else needs https; on Tailscale,
`tailscale serve --bg 5173` on the server gives it an https address.

Not part of the root pnpm workspace: it installs on its own with npm, and
`ios/` / `android/` are generated, never committed.

## Build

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
`http://localhost:5199` (the simulator reaches the Mac at `localhost`) with
that email and password.

The prototype's findings (share capture, the iOS 26 share-extension bug,
streaming) are in `git show 60dde1e:apps/mobile/FINDINGS.md`.
