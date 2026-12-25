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

A question about one save is answered from all of its text, or from its best passages when the text is longer than about 30,000 words or the language model runs on your own machine. The passages in its `sources` are then cut to their first words, and the chat keeps only the ones the answer cites. `404` when the save is gone, `400` when the chat named is about something else.

Returns `409` with `no_text` when the save has no text of its own, `llm_off` if the language model is off, or `vision_off` for a picture when the vision model is.
