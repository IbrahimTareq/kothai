// What is said, as words in a box. From Qasd's use-voice-input, with speech kept
// on the phone where it can be: a library is on its owner's own server, and what
// they say to it should go no further either.
import { ExpoSpeechRecognitionModule as Speech, useSpeechRecognitionEvent } from 'expo-speech-recognition'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSharedValue } from 'react-native-reanimated'
import { silence } from '../ui/Player'
import { haptics } from './haptics'
import { added, HEARD_NOTHING, loudness, phoneLanguage, whyNot } from './voice'

// Google's own recogniser that runs on the phone. No other says what it has installed.
const ON_PHONE = 'com.google.android.as'

async function staysHere(lang: string) {
  try {
    if (!Speech.supportsOnDeviceRecognition()) return false
    const { installedLocales } = await Speech.getSupportedLocales({ androidRecognitionServicePackage: ON_PHONE })
    return installedLocales.includes(lang)
  } catch {
    return false // Android 12 and older cannot be asked
  }
}

export function useVoice({
  long,
  text,
  onText,
  onProblem,
}: {
  /** Listens on through pauses, until it is told to stop. */
  long?: boolean
  text: string // what is in the box, which what is said is added to
  onText: (text: string) => void
  onProblem: (words: string) => void
}) {
  const [listening, setListening] = useState(false)
  const [available] = useState(() => {
    try {
      return Speech.isRecognitionAvailable()
    } catch {
      return false
    }
  })
  /** How loud it is, 0 to 1, for the wave. */
  const level = useSharedValue(0)
  // Every box on screen hears of the one microphone: only its own is written in.
  const mine = useRef(false)
  const before = useRef('') // what was there, to put back
  const said = useRef('') // that, and what is settled since

  const over = useCallback(() => {
    if (!mine.current) return
    mine.current = false
    level.set(0)
    setListening(false)
  }, [level])

  useSpeechRecognitionEvent('volumechange', e => {
    if (mine.current) level.set(loudness(e.value))
  })
  useSpeechRecognitionEvent('start', () => {
    if (mine.current) haptics.arm()
  })
  useSpeechRecognitionEvent('result', e => {
    const words = e.results[0]?.transcript.trim()
    if (!mine.current || !words) return
    const now = added(said.current, words)
    // One sentence is done and the next comes alone. A short one has no next, and
    // iPhone may say its last twice.
    if (long && e.isFinal) said.current = now
    onText(now)
  })
  useSpeechRecognitionEvent('end', over)
  useSpeechRecognitionEvent('error', e => {
    if (!mine.current) return
    if (!HEARD_NOTHING.includes(e.error)) onProblem(whyNot(e.error))
    over()
  })

  // Its screen has gone: the microphone goes with it.
  useEffect(
    () => () => {
      if (mine.current) Speech.abort()
      mine.current = false
    },
    [],
  )

  const start = async () => {
    if (mine.current) return
    const { granted } = await Speech.requestPermissionsAsync()
    if (!granted) return onProblem(whyNot('not-allowed'))
    const lang = phoneLanguage()
    const here = await staysHere(lang)
    before.current = said.current = text
    mine.current = true
    setListening(true)
    silence('') // or it would write down the episode
    Speech.start({
      lang,
      interimResults: true,
      continuous: !!long,
      addsPunctuation: true,
      requiresOnDeviceRecognition: here,
      androidAudioFocus: true,
      volumeChangeEventOptions: { enabled: true, intervalMillis: 70 },
    })
  }
  /** Done, with what has been heard so far: more would land in an emptied box. */
  const finish = useCallback(() => {
    if (!mine.current) return
    Speech.abort()
    over()
  }, [over])
  return {
    listening,
    available,
    level,
    start,
    /** Done talking: the last words are still on their way. */
    stop: () => {
      if (mine.current) Speech.stop()
    },
    /** As if nothing had been said. */
    cancel: () => {
      if (!mine.current) return
      Speech.abort()
      over()
      onText(before.current)
    },
    finish,
  }
}
