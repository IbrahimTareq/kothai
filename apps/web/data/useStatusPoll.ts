// The live model-status poll: is the language model off or still warming, is
// this a fresh install that has not been set up yet, and did the last daily
// backup fail.
//
// Lifted out of App.tsx as a unit. It was already self-contained — one effect,
// four pieces of state nothing else writes — but sitting inline it read as
// four more entries in a thirty-state component rather than as one poll.
//
// The poll never stops. A settings change can flip status back to "loading" at
// any time, so there is no terminal state to stop on; it just slows down once
// everything is ready.
import { useEffect, useState } from 'react'
import type { Status } from '@kothai/api'
import { API } from './api'

const TICK_LOADING_MS = 1300
const TICK_READY_MS = 4000
const TICK_ERROR_MS = 2200

interface StatusPoll {
  llmOff: boolean
  llmWarming: string
  upgradeNeeded: boolean
  // Why Ask finds by words only, or '' when it finds by meaning too.
  askNote: string
  backupFailure: Status['backupFailure']
  networkAddress: string | null
  // Null until the first poll resolves, as needsSetup is.
  account: Status['account'] | null
  // The last poll got no answer. Said only on the splash, which has nothing
  // else to show: it stayed on "Starting…" for as long as the server was away.
  unreachable: boolean
  // First-run gate: null until the first poll resolves; true shows first
  // run (fresh install), false enters the normal app.
  needsSetup: boolean | null
  // FirstRun flips the gate false itself, after its last screen — which
  // is why this is handed out rather than kept private.
  setNeedsSetup: (v: boolean) => void
}

export function useStatusPoll(): StatusPoll {
  const [llmOff, setLlmOff] = useState(false)
  const [llmWarming, setLlmWarming] = useState('')
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null)
  const [unreachable, setUnreachable] = useState(false)
  const [upgradeNeeded, setUpgradeNeeded] = useState(false)
  const [askNote, setAskNote] = useState('')
  const [backupFailure, setBackupFailure] = useState<Status['backupFailure']>(null)
  const [networkAddress, setNetworkAddress] = useState<string | null>(null)
  const [account, setAccount] = useState<Status['account'] | null>(null)

  useEffect(() => {
    let stop = false
    const tick = async () => {
      try {
        const s = await API.status()
        setUnreachable(false)
        // Decided once, from the first successful poll — afterwards FirstRun
        // owns the gate.
        setNeedsSetup(v => (v === null ? !s.configured : v))
        setUpgradeNeeded(s.ai.upgradeNeeded)
        // With a model there, "Keyword search only" read as a setting that had
        // not worked, for as long as the library took to index.
        const indexing = s.roles.embed.state !== 'off'
        setAskNote(
          !s.ai.keywordOnly
            ? ''
            : indexing
              ? 'Indexing your library. Ask matches words only until it’s done.'
              : 'Keyword search only',
        )
        setBackupFailure(f => (f?.at === s.backupFailure?.at ? f : s.backupFailure))
        setNetworkAddress(s.networkAddress)
        setAccount(a => (a?.email === s.account.email && a.owner === s.account.owner ? a : s.account))
        setLlmOff(s.roles.llm.state === 'off')
        // Tied to the llm role specifically, not the aggregate — the aggregate
        // can be "loading" because an unrelated role (e.g. vision) is warming
        // up in the background, which would otherwise show a misleading
        // message under a text answer that isn't waiting on that role at all.
        setLlmWarming(s.roles.llm.state === 'loading' ? s.roles.llm.message || 'Warming up the language model…' : '')
        if (!stop) window.setTimeout(tick, s.aggregate.state === 'loading' ? TICK_LOADING_MS : TICK_READY_MS)
      } catch {
        setUnreachable(true)
        if (!stop) window.setTimeout(tick, TICK_ERROR_MS)
      }
    }
    tick()
    return () => {
      stop = true
    }
  }, [])

  return {
    llmOff,
    llmWarming,
    upgradeNeeded,
    askNote,
    backupFailure,
    networkAddress,
    account,
    unreachable,
    needsSetup,
    setNeedsSetup,
  }
}
