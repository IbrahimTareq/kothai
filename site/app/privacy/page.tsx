import type { Metadata } from 'next'
import { HomeLayout } from 'fumadocs-ui/layouts/home'
import { DocsBody } from 'fumadocs-ui/page'
import { baseOptions } from '@/lib/layout.shared'

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What the Kothai app and this website do with your information.',
}

// The App Store, Google Play and the app's own Privacy links point here. Every
// sentence is a promise about the code: a change to what the phone keeps or
// sends (apps/mobile), to deleting (apps/server/routes/wipe.ts) or to
// components/analytics.tsx has to change this page and its date.
export default function PrivacyPage() {
  return (
    <HomeLayout {...baseOptions()}>
      <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
        <DocsBody>
          <h1>Privacy</h1>
          <p>Last updated 26 December 2026. This page is about the Kothai app for iPhone and Android, and this website.</p>

          <h2>The app</h2>
          <p>
            The app connects to a Kothai server that you, or someone you trust, runs. It sends what you save, your email
            address and your password to that server and nowhere else. The app itself sends nothing about you or your
            library to us, the people who make Kothai. Its links to our website, such as the one to this page, open in
            your browser and are counted like any other visit (see This website below). When you open a saved link, your
            phone visits that website.
          </p>
          <p>There are no ads and no tracking in the app, and we have put no analytics in it.</p>
          <p>
            One exception on Android: the code scanner is made by Google (ML Kit). The camera picture is read on your
            phone and is not sent to Google. Google does receive information about how the scanner is running, such as
            your phone model, the app’s name and version, an identifier for this installation, speed and errors.{' '}
            <a href="https://developers.google.com/ml-kit/android-data-disclosure">Google’s list of what it collects</a>.
          </p>

          <h2>What stays on your phone</h2>
          <ul>
            <li>Your server’s address and a key to it, in the phone’s secure storage.</li>
            <li>Saves still waiting to send, or not yet confirmed as sent, including their photos and PDFs.</li>
            <li>Copies of pictures and PDFs you have viewed, and of photos while they are being saved.</li>
            <li>A record of your last five saves: whether each one worked, and why not.</li>
          </ul>
          <p>Your password is not kept. The app is built not to store the text of your library on the phone.</p>
          <p>
            <strong>Disconnect</strong> removes the key from the phone and asks your server to cancel it. If the server
            cannot be reached, remove the key on the web, in Settings → Phone &amp; keys.
          </p>
          <p>
            Disconnect also clears the pictures and PDFs you have viewed. Waiting saves and the record of your last five
            saves stay. If saving was interrupted, a copy of what you were saving can stay: on Android until the app next
            starts, on an iPhone until you delete the app. If the phone’s key is removed on your server instead, viewed
            pictures and PDFs stay until the phone connects again.
          </p>
          <p>
            Deleting the app deletes its files. On an iPhone the key may stay behind in the phone’s secure storage, so
            disconnect first.
          </p>
          <p>On an iPhone, waiting saves and the key can also be in your iPhone’s backups, in iCloud or on a computer.</p>

          <h2>Permissions</h2>
          <ul>
            <li>
              <strong>Camera:</strong> only to take a photo you save, and to scan the code that connects your phone.
            </li>
            <li>
              <strong>Local network (iPhone):</strong> to reach a server in your home.
            </li>
            <li>
              <strong>Photos:</strong> the app gets only the ones you pick or share to it.
            </li>
            <li>
              <strong>Microphone and speech recognition:</strong> only while you speak a note or a question, after you
              tap the microphone. Your phone turns it into words. Where it can do that by itself, the sound does not
              leave the phone. Otherwise its speech service, Google’s or Apple’s, gets the sound. The app does not keep a
              recording.
            </li>
          </ul>
          <p>
            On Android the app also uses the internet, vibrates when you tap, and
            finishes sending waiting saves in the background.
          </p>

          <h2>Your server</h2>
          <p>
            Your server may visit the websites of links you save, to get their text and pictures. If its owner has
            connected an AI service, it sends that service what you save and what you ask. That service’s own privacy
            policy applies.
          </p>
          <p>
            If your server’s address starts with <code>http://</code> rather than <code>https://</code>, the app does not
            encrypt what it sends, your password included. Others on the network may be able to read it, unless something
            else, such as Tailscale, encrypts the connection.
          </p>

          <h2>Deleting your data</h2>
          <p>
            Items you delete go to the Trash for 30 days, then are gone for good. You can empty the Trash sooner. Chats
            and spaces you delete are gone at once. A picture you attached to a question on a server older
            than Kothai 3 stays until you erase all data, even after an update. To erase the whole library, open Kothai on the web and go to Settings → Backups
            &amp; data → Erase all data. Your account and settings stay.
          </p>
          <p>Neither one erases backups or other copies already made of your server.</p>

          <h2>This website</h2>
          <p>
            This site is hosted on GitHub Pages. GitHub{' '}
            <a href="https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection">
              logs visitors’ IP addresses
            </a>{' '}
            for security.
          </p>
          <p>
            We count visits with a tool called Umami. It records which pages are viewed, the page you came from, your
            browser, operating system and type of device, and roughly where you are.{' '}
            <a href="https://docs.umami.is/docs/faq">Umami says it does not use cookies</a>.
          </p>
          <p>
            Umami can also record where you click or tap on a page, how far you scroll and the size of your screen, so we
            can see which parts of a page people use. It does not record what you type.
          </p>
          <p>Your choice of light or dark is remembered in your browser.</p>

          <h2>Contact</h2>
          <p>
            Questions: <a href="mailto:support@getkothai.com">support@getkothai.com</a>
          </p>
        </DocsBody>
      </main>
    </HomeLayout>
  )
}
