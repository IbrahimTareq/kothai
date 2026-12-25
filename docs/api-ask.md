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
  }}
/>

Answers `{ answer, sources, chatId }`. With the header `Accept: text/event-stream` the answer arrives as it is written, in these events:

| Event | Data |
|---|---|
| `sources` | `{ sources }`, before any text |
| `delta` | `{ text }`, a piece of the answer |
| `done` | `{ chatId }` |
| `error` | `{ error, code }`, if it fails after it has begun |

An answer that needs no model, and one about a picture, come as plain JSON either way. Closing the connection stops the model, and the question is not recorded.

Sources are the items whose passages the model was given. An `[n]` in the answer names the passage with that `n` in `sources[].passages`, numbered in the order the model was shown them. A source with `passages: []` has no number. A chat saved before passages were cited has no `passages`, and there `[n]` is the nth source.

Returns `409` with `llm_off` if the language model is off, or `vision_off` for a picture when the vision model is.
