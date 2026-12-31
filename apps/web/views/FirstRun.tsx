// FirstRun — what a new install shows once its account exists: connect an AI
// service or skip, save a first link, then put it on a phone where one can reach
// it. Creating the account comes before,
// on the server's own page (apps/server/accounts/pages.ts), since the app is not
// served to someone who is not signed in.
import { useEffect, useState, type ReactNode } from 'react'
import type { Connected, Settings } from '@kothai/api'
import { ConnectPhone } from '../components/settings/ConnectPhone'
import { Icon } from '../components/icons'
import { KeyField } from '../components/settings/KeyField'
import { API, apiError } from '../data/api'
import { useKeys } from '../data/useKeys'
import { detectType } from '../domain/detect'
import { phoneAddress } from '../domain/phoneAddress'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Segmented } from '../ui/Segmented'

const Screen = ({
  title,
  lede,
  marks,
  children,
}: {
  title: string
  lede: ReactNode
  /** Ids of the services the title names, drawn over it. */
  marks?: string[]
  children: ReactNode
}) => (
  <div className="onboarding">
    <div className="onboarding-card">
      <span className="wordmark" role="img" aria-label="Kothai" />
      <header className="onboarding-head">
        {marks && (
          <div className="onboarding-marks">
            {marks.map(id => (
              <Icon key={id} name={id} size={40} />
            ))}
          </div>
        )}
        <h1>{title}</h1>
        <p className="onboarding-lede">{lede}</p>
      </header>
      {children}
    </div>
  </div>
)

const Alert = ({ children }: { children: ReactNode }) =>
  children && (
    <p className="conn-err" id="first-run-error" role="alert">
      {children}
    </p>
  )

export function FirstRun({
  networkAddress,
  onSave,
  onDone,
}: {
  networkAddress: string | null
  // Resolves to null on success, or the failure message to show.
  onSave: (url: string) => Promise<string | null>
  onDone: () => void
}) {
  const [step, setStep] = useState<'ai' | 'save' | 'phone'>('ai')
  // Only with an address that works as it stands: https, as on Railway, or one on
  // the home network. Otherwise it would have to ask for one, which is a question
  // for Settings and not for a first run.
  const reach = phoneAddress(location.origin, networkAddress)?.reach
  const reachable = reach === 'anywhere' || reach === 'wifi'
  if (step === 'ai') return <ConnectAi onNext={() => setStep('save')} />
  if (step === 'phone') return <FirstPhone {...{ networkAddress, onDone }} />
  return <FirstSave onSave={onSave} last={!reachable} onDone={reachable ? () => setStep('phone') : onDone} />
}

function FirstPhone({ networkAddress, onDone }: { networkAddress: string | null; onDone: () => void }) {
  const { keys, refresh } = useKeys()
  return (
    <Screen
      title="Put it on your phone"
      lede="Save from any app, and take your library with you. You can also do this later, in Settings → Phone & keys."
    >
      <ConnectPhone here {...{ keys, refresh, networkAddress }} />
      <footer className="onboarding-foot">
        <Button tone="ghost" size="lg" onClick={onDone}>
          Go to your saves
        </Button>
      </footer>
    </Screen>
  )
}

function ConnectAi({ onNext }: { onNext: () => void }) {
  const [cfg, setCfg] = useState<Settings | null>(null)
  const [done, setDone] = useState<Connected | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [warned, setWarned] = useState(false)
  useEffect(() => {
    API.settings()
      .then(setCfg)
      .catch(e => setErr(apiError(e, 'Could not reach Kothai. Reload the page to try again.')))
  }, [])

  // Connecting ends first run by itself, so closing the tab on the next screen
  // does not bring this one back. Going without has to say so.
  const goOn = async () => {
    setBusy(true)
    try {
      const { models } = await API.saveSettings({ configured: true })
      // Set up by the installer, and nothing there to read with: said once, since
      // the next screens would never show it.
      if (cfg?.source === 'env' && !cfg.envModels.llm && !models.llm && !warned) {
        setWarned(true)
        setErr(
          'It has no model Kothai can use, or did not answer, so AI is off for now. Restart Kothai once it is ready, or name a model in Settings → AI, under Advanced.',
        )
        setBusy(false)
      } else onNext()
    } catch (e) {
      setErr(apiError(e, 'That did not work. Try again.'))
      setBusy(false)
    }
  }

  // Asked again, since it says which service each job went to.
  const connected = async (c: Connected) => {
    setCfg(await API.settings())
    setDone(c)
  }

  if (done && cfg) {
    const jobs = [
      { does: 'Reads and labels what you save', role: 'llm' as const, on: true },
      { does: 'Describes pictures', role: 'vision' as const, on: done.pictures },
      {
        does: 'Finds things by meaning when you ask',
        role: 'embed' as const,
        on: done.search,
        without: 'Ask finds things by their words only.',
      },
      {
        does: 'Writes out what is said',
        role: 'speech' as const,
        on: cfg.endpoints.speech.configured && !!cfg.models.speech,
        without:
          'Videos with captions still get a transcript. For the rest, and podcasts, add a service in Settings → AI.',
      },
    ].map(j => ({ ...j, by: j.on ? cfg.catalogue.find(s => s.id === cfg.endpoints[j.role].providerId) : undefined }))
    const services = [...new Set(jobs.flatMap(j => j.by ?? []))]
    return (
      <Screen
        marks={services.map(s => s.id)}
        title={`${services.map(s => s.label).join(' and ')} ${services.length > 1 ? 'are' : 'is'} connected`}
        lede="This is what works now."
      >
        <ul className="onboarding-jobs">
          {jobs.map(j => (
            <li key={j.role} data-off={j.on ? undefined : ''}>
              <Icon name={j.on ? 'check' : 'close'} size={18} />
              <p>
                {j.does}
                <span className="sr-only">{j.on ? `: ${j.by?.label}` : ': not yet'}</span>
                {!j.on && j.without && <small>{j.without}</small>}
              </p>
              {j.by && <Icon name={j.by.id} size={18} />}
            </li>
          ))}
        </ul>
        {done.missing.length > 0 && (
          <p className="onboarding-note">
            Ollama can do the rest with {done.missing.length > 1 ? 'these models' : 'this model'}. Run this where Ollama
            is, then connect it again in Settings:
            {done.missing.map(m => (
              <code key={m}>ollama pull {m}</code>
            ))}
          </p>
        )}
        {!done.search && !done.missing.length && (
          <>
            <p className="onboarding-note">Another service can do just the search by meaning. This is optional.</p>
            <KeyField services={cfg.catalogue} job="embed" onConnected={connected} />
          </>
        )}
        <footer className="onboarding-foot">
          <Button tone="solid" size="lg" onClick={onNext}>
            Continue
          </Button>
        </footer>
      </Screen>
    )
  }

  if (cfg?.source === 'env')
    return (
      <Screen
        title="AI is set up already"
        lede={`Kothai was installed to use ${[...new Set(Object.values(cfg.endpoints).flatMap(e => e.host ?? []))].join(' and ')}. You can see its models in Settings → AI, under Advanced.`}
      >
        <Alert>{err}</Alert>
        <footer className="onboarding-foot">
          <Button tone="solid" size="lg" onClick={goOn} disabled={busy}>
            Continue
          </Button>
        </footer>
      </Screen>
    )

  return (
    <Screen
      title="Connect an AI service"
      lede="It reads what you save, gives it a title and tags, and answers your questions about it. You can change this any time in Settings."
    >
      {cfg && <KeyField services={cfg.catalogue} onConnected={connected} />}
      <Alert>{err}</Alert>
      <footer className="onboarding-foot">
        <Button tone="ghost" size="lg" onClick={goOn} disabled={busy}>
          Skip for now
        </Button>
      </footer>
    </Screen>
  )
}

// Something to save for someone with nothing in hand, each of a kind people keep
// and in its own shape, with its own picture. Kothai has to be able to read them:
// IGN's site refuses it, as do The Atlantic and Serious Eats, so the review is
// IGN's on YouTube. A picture's address has to last, too. TikTok's run out in two
// days, so that one is the same shot from its maker's own YouTube.
const EXAMPLES = [
  {
    url: 'https://www.youtube.com/watch?v=agBEh5aZ_Go',
    title: 'IGN reviews GTA 6',
    mark: 'youtube',
    ratio: 16 / 9,
    image: 'https://i.ytimg.com/vi/agBEh5aZ_Go/hq720.jpg',
  },
  {
    url: 'https://www.instagram.com/p/DhQZF87D6-1/',
    title: 'Where to go in January',
    mark: 'instagram',
    ratio: 4 / 5,
    image: 'https://www.instagram.com/p/DhQZF87D6-1/media/?size=m',
  },
  {
    url: 'https://www.tiktok.com/@jacksdiningroom/video/7593412778115861815',
    title: 'Tokyo food spots',
    mark: 'tiktok',
    ratio: 9 / 16,
    image: 'https://i.ytimg.com/vi/UFsq91lmbGc/oardefault.jpg',
  },
  {
    url: 'https://www.goodreads.com/book/show/3',
    title: 'Harry Potter',
    mark: 'article',
    ratio: 2 / 3,
    image: 'https://m.media-amazon.com/images/S/compressed.photo.goodreads.com/books/1474154022i/3.jpg',
  },
  {
    url: 'https://www.kingarthurbaking.com/recipes/no-knead-crusty-white-bread-recipe',
    title: 'No-knead crusty bread',
    mark: 'web',
    ratio: 3 / 2,
    image: 'https://www.kingarthurbaking.com/sites/default/files/2026-02/No-Knead-Crusty-White-Bread-12.jpg',
  },
]

function FirstSave({
  onSave,
  last,
  onDone,
}: {
  onSave: (url: string) => Promise<string | null>
  last: boolean
  onDone: () => void
}) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!detectType(url)) return setErr('Paste a link starting with https://')
    setBusy(true)
    const failed = await onSave(url.trim())
    setBusy(false)
    if (failed) setErr(failed)
    else onDone()
  }
  return (
    <Screen title="Save your first link" lede="Paste anything you want to find again: an article, a video, a recipe.">
      <form className="key-row" onSubmit={save}>
        <Input
          // Not where it is touched: the keyboard came up over the examples.
          autoFocus={!(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches)}
          type="url"
          inputMode="url"
          aria-label="Link"
          placeholder="https://"
          aria-invalid={!!err}
          aria-describedby={err ? 'first-run-error' : undefined}
          value={url}
          onChange={e => {
            setUrl(e.target.value)
            setErr(null)
          }}
        />
        <Button type="submit" tone="solid" disabled={busy || !url.trim()}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </form>
      <Alert>{err}</Alert>
      <section className="onboarding-examples">
        <p className="eyebrow">Or try one of these</p>
        {/* Into the box, not saved: nothing is saved but by Save. */}
        <Segmented
          tiles
          label="Example links"
          value={url}
          onChange={u => {
            setUrl(u)
            setErr(null)
          }}
          options={EXAMPLES.map(e => ({
            value: e.url,
            ratio: e.ratio,
            label: (
              <>
                <span className="seg-pic">
                  {/* One that does not load, offline or moved, leaves the plain panel. */}
                  <img
                    src={e.image}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={ev => {
                      ev.currentTarget.hidden = true
                    }}
                  />
                  <Icon name={e.mark} size={14} />
                </span>
                <b>{e.title}</b>
              </>
            ),
          }))}
        />
      </section>
      <footer className="onboarding-foot">
        <Button tone="ghost" size="lg" onClick={onDone}>
          {last ? 'Go to your saves' : 'Skip for now'}
        </Button>
      </footer>
    </Screen>
  )
}
