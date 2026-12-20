# Chats

Manage chat conversation history.

## GET /api/v1/chats

Returns `{ chats, next, total }`, most recently used first. Pass `next` back as `cursor` for the following page; it is `null` on the last. `limit` is at most 200.

## GET /api/v1/chats/:id

Returns `{ chat }` with its `messages`. A question has an `image`, or `null`. An answer has the `sources` it cited, as they were then, so it still reads properly after one is deleted.

## PATCH /api/v1/chats/:id

<TypeTable
  type={{
    title: {
      description: 'New title for the chat',
      type: 'string',
    },
  }}
/>

## DELETE /api/v1/chats/:id

Deletes the chat and its messages.
