// The last press of "Sort my saves", or what it is doing.
export interface SpaceSort {
  state: 'running' | 'done' | 'failed' | 'undone'
  at: string // when it was asked for
  done: number // saves judged so far, of `total`
  total: number
  left: number // that fit nowhere, once done
  undo: boolean // whether there is a press to take back: this one, or the one before
  spaces: { id: string; name: string; made: boolean; count: number }[] // the fullest first
  error?: string
  now?: SortNow // only while it runs; absent from an older server
}

// What a running sort has so far. Nothing is filed until every save is judged,
// so this is a look ahead, and gone if it stops.
export interface SortNow {
  pile: SortCard[] // a few of the saves, before any has a place
  // None until they are chosen. `id` is null for one still to be made.
  spaces: { id: string | null; name: string; count: number; cards: SortCard[] }[] // `cards`: the last few put in it
}
export interface SortCard {
  id: string
  title: string
  thumb: string | null
}
