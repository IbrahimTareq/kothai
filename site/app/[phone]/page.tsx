import type { Metadata } from 'next'
import { HomeLayout } from 'fumadocs-ui/layouts/home'
import { DocsBody } from 'fumadocs-ui/page'
import { baseOptions } from '@/lib/layout.shared'
import { REPO } from '@/lib/constants'

// getkothai.com/android and /iphone: where every Kothai sends someone who has no
// app yet. Installs keep these addresses for good, so they must always answer.
// They linked to a page that was not published, and people met a 404.
//
// When a download is out, send its page there, and take 'phone' out of
// UNPUBLISHED (lib/sync.ts).
const PHONES = {
  android: { name: 'Android', build: 'on-an-android-phone' },
  iphone: { name: 'iPhone', build: 'on-an-iphone' },
}
type Props = { params: Promise<{ phone: keyof typeof PHONES }> }

export const dynamicParams = false
export const generateStaticParams = () => Object.keys(PHONES).map(phone => ({ phone }))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = PHONES[(await params).phone]
  return { title: `Kothai for ${name}`, description: `Get the Kothai app for ${name}.` }
}

export default async function PhonePage({ params }: Props) {
  const { name, build } = PHONES[(await params).phone]
  return (
    <HomeLayout {...baseOptions()}>
      <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
        <DocsBody>
          <h1>Kothai for {name}</h1>
          <p>The {name} app is coming soon. There is nothing to download yet.</p>
          <p>Until then, Kothai works in your phone’s browser, at the address you open it at now.</p>
          <p>
            Comfortable with developer tools?{' '}
            <a href={`${REPO}/blob/main/apps/mobile/README.md#${build}`}>Build the app yourself</a>.
          </p>
        </DocsBody>
      </main>
    </HomeLayout>
  )
}
