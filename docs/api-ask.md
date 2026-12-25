# Ask

Question answering with retrieval-augmented generation.

## POST /api/v1/ask

<TypeTable
  type={{
    question: {
      description: 'The question to ask',
      type: 'string',
      required: true,
    },
    image: {
      description: 'A picture to ask about, as a base64 data URL',
      type: 'string',
    },
    chatId: {
      description: 'Continue an existing chat conversation',
      type: 'string',
    },
    itemId: {
      description: 'Ask about this save alone. A chat stays on the save it began on, so a follow-up needs only its `chatId`',
      type: 'string',
    },
  }}
/>

Answers `{ answer, sources, chatId }`, with `show` when the saves are the answer. With the header `Accept: text/event-stream` the answer arrives as it is written, in these events:

| Event | Data |
|---|---|
| `sources` | `{ sources }`, before any text. Sent again as `{ sources, show }` when the saves are the answer |
| `delta` | `{ text }`, a piece of the answer |
| `done` | `{ chatId }` |
| `error` | `{ error, code }`, if it fails after it has begun |

An answer that needs no model, and one about a picture, come as plain JSON either way. Closing the connection stops the model, and the question is not recorded.

Sources are the items whose passages the model was given. An `[n]` in the answer names the passage with that `n` in `sources[].passages`, numbered in the order the model was shown them. A source with `passages: []` has no number. A chat saved before passages were cited has no `passages`, and there `[n]` is the nth source.

When you ask to see saves ("show me…", "which videos…"), the answer is one line and `sources` are the saves to show, best first. `show.all` is `{ q, total }`, a search of the library that finds more like them, or `null` when there are no more. The line has no `[n]` in it.

Name something you are doing ("what helps with opening a bakery?") and the saves of use to it are shown the same way, up to 24, found by several searches, so they need not mention it. `show.all` is then `null`.

Tell it to file saves and it does: "put these in a space", "tag my coffee saves", "sort my travel saves into spaces". It adds to spaces and adds tags, and never removes, renames or deletes. `show.did` says what was done, and `sources` are the first 24 of those saves:

| Field | What it is |
|---|---|
| `id` | what to undo it by |
| `spaces` | `{ id, name, made, count }` for each space added to. `made` when it is new |
| `tags` | `{ tag, count }` for each tag added |
| `undone` | `true` once it has been undone |

A question about one save is only ever answered: it files nothing.

A question about one save is answered from all of its text, or from its best passages when the text is longer than about 30,000 words or the language model runs on your own machine. The passages in its `sources` are then cut to their first words, and the chat keeps only the ones the answer cites. `404` when the save is gone, `400` when the chat named is about something else.

Returns `409` with `no_text` when the save has no text of its own, `llm_off` if the language model is off, or `vision_off` for a picture when the vision model is.

## POST /api/v1/ask/filed/:id/undo

Takes back what one answer filed, by its `show.did.id`: the saves leave the spaces it put them in, the tags it added go, and a space it made is deleted unless you have since put something of your own in it. Answers `{ ok: true }`, also when it was undone already, and `404` when there is no such answer.
