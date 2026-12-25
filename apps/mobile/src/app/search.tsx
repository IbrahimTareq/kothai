import { useLocalSearchParams } from 'expo-router'
import { View } from 'react-native'
import { useItems } from '../lib/data'
import { Message } from '../ui/controls'
import { Bar } from '../ui/Header'
import { Wall } from '../ui/Wall'

// Every save a search finds, opened over the answer that showed some of them:
// Everything is a tab, and going there would leave the chat.
export default function Search() {
  const { q } = useLocalSearchParams<{ q: string }>()
  const list = useItems({ q })
  return (
    <>
      <Bar title={q} />
      <Wall
        list={list}
        header={<View style={{ height: 8 }} />}
        empty={<Message title="Nothing found" body={`Nothing here matches “${q}”`} />}
      />
    </>
  )
}
