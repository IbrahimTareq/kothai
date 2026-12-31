# Kothai for Android and iPhone

Your library on your phone: an Expo app (Expo Router, React Query, FlashList)
that shows what a Kothai server holds, and a way to save to it from any app's
share sheet.

- **Everything** searches, filters and scrolls the library; **Spaces** and
  **Ask** are the web's, without the canvas; **+** saves a link, a note or
  photos; **Settings** has the server it is connected to, what is waiting to
  send, and the web's pages (`src/app/settings/`): AI, Import, Backups & data,
  Phone & keys. Connecting another phone stays on the web, which shows the code.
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
- **Declutter**, a tab, deals old saves of one
  topic a card at a time: right keeps, left lets go to the trash, and Undo goes
  back to the start of the sitting (`src/lib/deck.ts`). A server without it
  answers 404, which the tab says.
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
`NSAllowsLocalNetworking`). Anything else needs https. Android has no such
exception to make, so there http works to any address typed with `http://`.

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

## Releasing

Commits that touch `apps/mobile` collect in their own release pull request,
"release app 1.1.0", beside the server's. A change only in `packages/api` does
not open one.

1. If a server release is needed too, it goes out first.
2. Optional: edit the store notes in that pull request, in
   `fastlane/metadata/en-US/release_notes.txt` (App Store and TestFlight) and
   `fastlane/metadata/android/en-US/changelogs/default.txt` (Play). Do it just
   before merging: the next push to `main` rewrites the branch. They stay until
   edited again.
3. Merge it. That pushes the tag `app-v1.1.0`, which starts
   `.eas/workflows/release.yml` at Expo.
4. Watch it on [expo.dev](https://expo.dev), under the project's Workflows. When
   it is done, the iPhone build is in TestFlight and waiting for Apple's beta
   review, the Play build is on the internal track, both listings have their text
   and notes, and the APK is on the GitHub release and at
   <https://github.com/IbrahimTareq/kothai/releases/download/android/kothai.apk>.
5. Press submit in App Store Connect and promote in Play Console. Neither happens
   by itself.

**One job failed.** Open the run, then **Re-run workflow → Re-run from failed
jobs**: the finished builds are used again. If a store already took the build, it
refuses the same number twice, so release a new patch version instead.

Rerun a red **Put the APK on GitHub** at once: until then the download may be
missing. Never edit the title of the `android` release by hand; the script reads
from it which version is there.

**Play says "Only releases with status draft may be created on draft app".** The app
has not had its first release yet. Set `"releaseStatus": "draft"` beside `track` in
`eas.json` and `release_status: "draft"` in the Android listing of
`fastlane/Fastfile`, release again, and finish the release in Play Console. Remove
both once the app has left draft.

**After uploading a bundle by hand,** run `fastlane android listing` from the Mac: the
workflow cannot send that version's text.

**TestFlight builds expire after 90 days.** Until the app is in the App Store,
release at least that often. If nothing is waiting, a dependency update committed
as `fix(mobile): …` opens a release.

The version is in `package.json`, raised by Release Please; the build number comes
from it (`version.js`).

### Screenshots

[Goldie](https://github.com/kacperkapusciak/goldie) takes them from the sample
library (`store/SOURCES.md`) on an iPhone simulator and an Android emulator. They are
not in git. Needs ffmpeg, an iPhone 17 Pro Max simulator and a Pixel 10 Pro emulator.

1. Run a scratch server (below) and restore `store/sample-library.tar.gz` into it, in
   Settings.
2. Put its address and sign-in in `.argent/secrets.env`, which git ignores:
   `KOTHAI_URL=http://localhost:5199`, `KOTHAI_EMAIL=…`, `KOTHAI_PASSWORD=…`. The
   emulator needs `adb reverse tcp:5199 tcp:5199`.
3. Build with `eas build --platform all --profile screenshots`, and put the two
   results in `goldie/builds/` as `Kothai.app` and `kothai.apk`.
4. `GOLDIE_CONFIG=goldie/goldie.config.ts npx -y goldie@0.5.0 capture`, then the same
   with `frame` and `verify`. Look at every picture in `goldie/out/`.
5. `scripts/sync-store-assets.sh`, then `fastlane ios listing` and
   `fastlane android listing`.

The flows in `.argent/flows/` find things by their words on screen, so a changed word
breaks one, and Goldie names the step.

### The reviewers' server

`.github/workflows/review-server.yml` puts the sample library back every day on the
Kothai that store reviewers sign in to, and can be run by hand. It needs three GitHub
secrets, `REVIEW_URL` (https), `REVIEW_EMAIL` and `REVIEW_PASSWORD`, and does nothing
until they are set. After that, a failed run means the reviewers' sign-in or the
library is broken, and GitHub emails about it.

- GitHub stops scheduled workflows after 60 days without activity in the repository.
  Turn it back on under Actions → Review server.
- A restore leaves the AI settings alone. Set the AI key with environment variables
  on that server, so a reviewer cannot remove it in Settings.
- A run that is killed can leave its key, "Daily reset", behind. Remove it in
  Settings → Phone & keys.

### Keys

None of them is in git.

| | |
|---|---|
| Android signing key | 1Password (the backup that counts), Expo's credentials, Google |
| iPhone certificate | Expo makes and keeps it; it can be remade |
| Play service account | Expo's credentials, for the upload, and `PLAY_SERVICE_ACCOUNT_JSON` (file), for the text. On the Mac: `../secrets/kothai-play-service-account.json`, beside this repository |
| App Store Connect key | Expo's credentials, for the upload, and `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (file), for the text. On the Mac: `../secrets/AuthKey_<ASC_KEY_ID>.p8`, with both ids exported |
| GitHub token | `GITHUB_RELEASE_TOKEN` (secret): fine-grained, this repository only, Contents read and write |

The names in capitals are variables of the Expo project. A job can read every
variable of its Expo environment, and builds and fastlane run other people's
code, so each goes in one environment only:

| Environment | Holds | Read by |
|---|---|---|
| `development` | `GITHUB_RELEASE_TOKEN`, which can push to this repository | the job that puts the APK on GitHub |
| `production` | `PLAY_SERVICE_ACCOUNT_JSON`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` | the two jobs that send store text |
| `preview` | nothing, and keep it so | builds and uploads |

### Setting it up

Once, by the owner of the `bisicos` Expo organisation, which also holds Qasd. Run the
commands in `apps/mobile`. Each part works without the ones after it: a failed store
upload does not keep the APK from GitHub.

**1. Expo**

The project is [bisicos/kothai](https://expo.dev/accounts/bisicos/projects/kothai). In
its GitHub settings, connect this repository with `apps/mobile` as the base directory.
Until then a tag starts nothing.

The free plan gives the organisation 15 builds a month for each platform, Qasd's
included. A Kothai release uses two for Android and one for iPhone. In December 2026
Qasd had used them all, and a release would have had to wait for the new month:
`npx eas-cli account:usage bisicos` says what is left.

**2. Android, from GitHub**

1. `npx eas-cli credentials -p android`, profile `production`: let Expo make a new
   keystore, then download it and put the file and its passwords in 1Password. Every
   later version has to be signed with it: without it, everyone installs again.
2. On GitHub, make the token in the table above. On expo.dev, add it to the
   `development` environment as `GITHUB_RELEASE_TOKEN`, secret. Never in a command.

The next app release then puts the APK at its permanent address. Try it on a phone
before linking to it.

**3. iPhone, through TestFlight**

1. In App Store Connect, make the app with the id `app.kothai.mobile`. Its Apple ID
   (App Information) goes in `eas.json` as `submit.production.ios.ascAppId`. Commit it.
2. `npx eas-cli credentials -p ios`, profile `production`, for both the app and its
   share extension, `app.kothai.mobile.share`: the workflow cannot answer questions.
   Add the App Store Connect key there too. Qasd's works for every app of the team.
3. Set up the reviewers' server (above): Apple signs in to it before outsiders may test.
4. In TestFlight, make an outside group named `Public`, and fill in the test
   information, the reviewers' sign-in included.

**4. Google Play**

1. In Play Console, make the app, then give Google the signing key from part 2 (Play
   app signing → Provide a copy). This has to be before any open-testing or production
   release, or the APK and the Play app can never replace each other.
2. Make a service account for Kothai as `docs/store-release.md` in Qasd's repository
   says, and upload it with `npx eas-cli credentials -p android`.
3. Upload the first bundle by hand: Google takes none from a script before that.

**5. Store text.** Add the `production` variables in the table above.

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
