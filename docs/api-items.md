# Items

Everything you save is an item. Its `note` is what you wrote about it yourself.

## GET /api/v1/items

A page of the library, newest first. Every parameter is optional.

<TypeTable
  type={{
    q: {
      description: 'Words to find, all of them, anywhere in the item. The last matches from its start. A link finds the item saved for it',
      type: 'string',
    },
    type: {
      description: 'One or several, comma separated',
      type: '"link" | "video" | "image" | "pdf" | "note" | "audio"',
    },
    source: {
      description: 'One or several, comma separated',
      type: '"github" | "reels" | "igposts" | "x" | "tiktok" | "reddit" | "web"',
    },
    space: {
      description: 'Only the items of this Space. An unknown one answers 404',
      type: 'string',
    },
    sort: {
      description: '`oldest`, or newest first',
      type: 'string',
    },
    exclude: {
      description: 'Ids to leave out of the page and its counts, comma separated',
      type: 'string',
    },
    limit: {
      description: 'Items per page, at most 500',
      type: 'number',
      default: 120,
    },
    cursor: {
      description: '`next` from the page before. Send the same other parameters with it',
      type: 'string',
    },
  }}
/>

```json
{
  "items": [{ "id": "…", "type": "link", "title": "…", "note": "", "thumb": "/api/v1/files/…" }],
  "next": "eyJ…",
  "first": { "total": 1885, "facets": { "types": {}, "sources": {} }, "pending": 0, "since": "eyJ…" }
}
```

An item's `found` lists what the save names, in the post's order: `{ id, kind, name, city, details }`, where `kind` is `place`, `recipe`, `film`, `book` or `product`. `details` holds what is known of it, such as `what`, `area`, `region` and `country` for a place, or `ingredients` and `steps` for a recipe. A film that could be looked up also has `imdb` (its id there), `rating`, `plot` and `poster`, a picture's address.

Two more narrow it: `when`, a year or a month (`2025`, `2025-03`), and `tag`, one or several with commas, of which a save has all. With `choices=1`, `first.choices` counts what every filter could be set to with the others as they are: `types`, `sources`, `when` and the 12 commonest `tags`, or with `find` those that contain it.

`next` is `null` on the last page. `first` comes only without a `cursor`: the total, how many of each type and source the search matches (whichever are picked), how many items are still being worked on, and where to start asking for [changes](/docs/reference/api).

A page starts after the last item of the one before it, so saves and deletes in between repeat nothing and skip nothing.

## GET /api/v1/items/similar

What `q` finds by meaning and not by its words: up to 24 items, best first, as
`{ items }`. It takes `q`, `type`, `source`, `space` and `exclude`, as above, and
is asked apart so that the word matches never wait on an embedding call.

The list is empty, with a 200, for an empty `q`, a pasted link, no embedding
model, a library still being indexed, or an embedding service that did not
answer.

## POST /api/v1/items

Saves a link. This is the route for scripts and Shortcuts, and the only one a [`save` key](/docs/reference/api/api-auth#keys) opens.

<TypeTable
  type={{
    url: {
      description: 'The http(s) link to save. Anything else is refused with a 400 and `code: "links_only"`',
      type: 'string',
      required: true,
    },
    note: {
      description: 'Your own words about it, up to 4,000 characters',
      type: 'string',
    },
  }}
/>

Answers `{ "item": { … } }` at once. The page is fetched, labelled and indexed in the background, and `pending` stays `true` until that is done. An Instagram post waits its turn on a slower lane, so after a large import they stay pending longest.

Saving a link that is already saved answers that card with `alreadySaved: true`, adds the note to its note, and reads the page again if it was last read over a day ago. The card keeps its place on the board.

Saving a link that is in the trash brings that item back: the answer has its old id and `alreadySaved: false`, it is dated now, and the note is added to its own.

## Declutter

Old saves, a pile at a time: keep some, let the rest go to the trash, and undo the whole pile if it was a mistake.

A save is old when all of these hold:

- It was saved over 6 months ago.
- It has not been opened for 6 months, nor kept in a pile or restored from the trash for a year.
- It has no highlights and no note of yours, and is not a note you typed.
- It is in no Space, unless that Space collects by tags or Kothai adds to it.

| Endpoint | Description |
|---|---|
| `GET /api/v1/declutter?after=<topic>` | The next pile: `{ pile }`, or `{ "pile": null }` when nothing old is left. A pile is `{ topic, total, items }`: up to 20 items of one `category`, oldest first, and how many old saves it has in all. Categories with fewer than 8 old saves, and items with no category, share one pile whose `topic` is `null`. The topic is drawn at random, bigger ones more often. `after` is the one you were just shown, which then comes up only if it is the last; send `after=` with nothing after it for the shared pile |
| `POST /api/v1/declutter` | Decide a pile: `{ keep, letGo }`, two lists of at most 100 ids. An id in both is kept. Answers `{ kept, letGo }`, how things now stand: the ids that are kept, and those of `letGo` that are in the trash. A save that is gone for good is in neither, and one that has gained a note, a highlight or a Space since is not let go. If the answer is lost, send it again: the second answer is the same. An id in `keep` that is already in the trash is restored |
| `POST /api/v1/declutter/undo` | Put it back as it was: `{ keep, letGo }`, with the `kept` and `letGo` that the decision answered. Answers `{ ok: true }` |
| `POST /api/v1/items/:id/opened` | Say that you opened an item. Fetching one does not count. One saved before Kothai listed what a save names is read for that now, once: `{ ok: true, reading: true }`, and the item is `pending` until it has been |

## Bring back

Three old saves a week that are worth another look, each like something you saved lately. No AI is used.

- A pick was saved over 6 months ago and not opened for 6 months. If that gives fewer than three, saves over 1 month old and not opened for 1 month fill the rest.
- It shares at least two tags with one of your 30 newest saves, and rare tags count for more. The 30 newest are never picked themselves, so a library of 30 or fewer has no picks.
- The same three stay all week. A week starts on Monday, in the server's time zone. A save that was shown is not picked again for a year.
- When fewer fit, there are fewer. Saves in the trash, or with no labels yet, are left out.

| Endpoint | Description |
|---|---|
| `GET /api/v1/bring-back` | This week's: `{ week, picks }`. `week` is its Monday, as `2026-12-21`. Each pick is `{ item, because }`, where `because` is the recent save it is like, `{ id, title, createdAt }`, or null when that has been deleted |
| `POST /api/v1/bring-back/hide` | Hide them until next Monday, on every device: `{ week }`, as it was given. Answers `{ ok: true }` |

## Audio

A podcast episode's item has its `audio`: `{ src, seconds, state, note, costUsd }`. `src` is where it plays from, on the show's own host. `state` is how far its transcript is:

| `state` | Meaning |
|---|---|
| `none` | There is no audio |
| `waiting` | It is being transcribed, or about to be |
| `ask` | It waits for your word. `costUsd` is about what it would cost, or `null` when that is not known |
| `off` | No [speech model](/docs/models#speech) is connected |
| `failed` | It could not be transcribed |
| `done` | The transcript is the item's `text`, and `textSource` is `transcript` |

`note` is a sentence to show as it is, such as why a Spotify episode has no transcript. A transcript's `text` is Markdown: each paragraph opens with its time, as `[12:34]`.

## Other endpoints

| Endpoint | Description |
|---|---|
| `GET /api/v1/items/:id` | One item in full: also its `text`, where that came from (`textSource`), `imageText`, `tagsEdited`, `importedAt`, its key `points` and its `highlights` (`{ id, quote, start, end, page }`: `start` and `end` are offsets into `text`, null when the quote is no longer in it; `page` is for PDFs), and its `audio` (below). With `?passages=1`, also its `passages`, in reading order (`{ id, kind, text, at, page, foundId }`): the pieces an answer can cite. They are sent only when asked |
| `PATCH /api/v1/items/:id` | Change `{ tags?, note? }`. Tags changed here are yours, and never relabelled in bulk |
| `DELETE /api/v1/items/:id` | Move it to the trash. After 30 days there it is deleted for good, with its pictures |
| `POST /api/v1/items/:id/relabel` | Label it again, discarding its tags. With `?afresh=1`, fetch it and read all of it again as a new save, keeping tags you chose |
| `POST /api/v1/items/:id/transcribe` | Transcribe an episode or an audio file whose `audio.state` is `ask` or `failed`. Asked twice, it is done once. Answers with the item, or `409`: `speech_off` with no speech model, `no_audio` when there is nothing to hear |
| `POST /api/v1/items/:id/look` | Have the vision model read a save's pictures for what they name, once. Answers with the item, `pending` until it is done. `409` with `vision_off` without a vision model |
| `POST /api/v1/items/:id/slides` | Fetch an Instagram post's slides, once. Answers with the item |
| `POST /api/v1/items/:id/highlights` | Highlight `{ start, end }` of an article's, a transcript's or a PDF's `text`, at most 2,000 characters. It merges with the highlights it overlaps. Answers with the item |
| `DELETE /api/v1/items/:id/highlights/:hid` | Remove a highlight. Answers with the item |
| `DELETE /api/v1/items/:id/found/:fid` | Take a wrong find off the item. It stays away when the save is read again. Answers with the item |
| `POST /api/v1/items/:id/found/:fid/restore` | Put a removed find back. Answers with the item |
| `GET /api/v1/trash` | What is in the trash, last deleted first: `{ items }`, each with its `deletedAt` and `daysLeft` |
| `POST /api/v1/trash/:id/restore` | Put it back as it was. Answers with the item, or 404 if it is not in the trash |
| `DELETE /api/v1/trash?through=<deletedAt>` | Empty the trash: everything deleted up to that moment is gone for good, and anything deleted later stays. `through` is required, and is a `deletedAt` exactly as the list gave it, the newest you were shown. Answers `{ deleted }`, how many |
| `GET /api/v1/files/:id` | A picture. `thumb`, `slides` and a chat's `image` are these addresses |
