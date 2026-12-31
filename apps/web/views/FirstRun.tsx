// FirstRun — what a new install shows once its account exists: connect an AI
// service or skip, save a first link, then put it on a phone where one can reach
// it. Creating the account comes before,
// on the server's own page (apps/server/accounts/pages.ts), since the app is not
// served to someone who is not signed in.
import { useEffect, useState, type ReactNode } from 'react'
import type { Connected, Settings } from '@kothai/api'
import { ConnectPhone } from '../components/settings/ConnectPhone'
import { KeyField } from '../components/settings/KeyField'
import { API, apiError } from '../data/api'
import { useKeys } from '../data/useKeys'
import { whatWorks } from '../domain/connected'
import { detectType } from '../domain/detect'
import { phoneAddress } from '../domain/phoneAddress'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'

const Screen = ({ title, lede, children }: { title: string; lede: ReactNode; children: ReactNode }) => (
  <div className="onboarding">
    <div className="onboarding-card">
      <header className="onboarding-head">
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
      title="Put Kothai on your phone"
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

  if (done)
    return (
      <Screen title="AI is connected" lede={whatWorks(done)}>
        {done.missing.length > 0 && (
          <p className="onboarding-note">
            Ollama can do the rest with {done.missing.length > 1 ? 'these models' : 'this model'}. Run this where Ollama
            is, then connect it again in Settings:
            {done.missing.map(m => (
              <code key={m}>ollama pull {m}</code>
            ))}
          </p>
        )}
        {!done.search && !done.missing.length && cfg && (
          <>
            <p className="onboarding-note">Another service can do just the search by meaning. This is optional.</p>
            <KeyField services={cfg.catalogue} job="embed" onConnected={setDone} />
          </>
        )}
        <footer className="onboarding-foot">
          <Button tone="solid" size="lg" onClick={onNext}>
            Continue
          </Button>
        </footer>
      </Screen>
    )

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
      {cfg && <KeyField services={cfg.catalogue} onConnected={setDone} />}
      <Alert>{err}</Alert>
      <footer className="onboarding-foot">
        <Button tone="ghost" size="lg" onClick={goOn} disabled={busy}>
          Skip for now
        </Button>
      </footer>
    </Screen>
  )
}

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
          autoFocus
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
      <footer className="onboarding-foot">
        <Button tone="ghost" size="lg" onClick={onDone}>
          {last ? 'Go to your saves' : 'Skip for now'}
        </Button>
      </footer>
    </Screen>
  )
}
