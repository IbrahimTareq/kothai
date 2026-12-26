# Spaces

Manage Spaces and what is in them.

## GET /api/v1/spaces

Returns `{ spaces }`, each with its `itemIds`, `count`, `tags`, `covers` (its newest few items), `canvas` and `auto`: whether Kothai sorts new saves into it.

## POST /api/v1/spaces

<TypeTable
  type={{
    name: {
      description: 'Name of the Space',
      type: 'string',
      required: true,
    },
    tags: {
      description: 'An item with any of these tags is added by itself',
      type: 'string[]',
    },
    parentId: {
      description: 'Id of the Space to create this one inside. Omit for a top-level Space',
      type: 'string',
    },
  }}
/>

## PATCH /api/v1/spaces/:id

Changing a Space, or what is in it, answers with the `{ space }` as it is now.

<TypeTable
  type={{
    name: {
      description: 'New name',
      type: 'string',
    },
    description: {
      description: 'What the Space is for, up to 500 characters. An empty string clears it',
      type: 'string',
    },
    tags: {
      description: 'Replaces the tags that add items by themselves',
      type: 'string[]',
    },
    canvas: {
      description: 'Canvas layout data',
      type: 'object',
    },
    auto: {
      description: 'Whether Kothai sorts new saves into it, by its name and description',
      type: 'boolean',
    },
    parentId: {
      description: 'Move the Space inside another. null moves it to the top level',
      type: 'string | null',
    },
  }}
/>

On create or update, a `parentId` that is not a Space id, is the Space itself, or is a Space inside it answers 400.

## POST /api/v1/spaces/sort

Sorts the library: the language model picks 8 to 15 Spaces, and puts every save in one or two of them, or in none. It takes about a minute for 2,000 saves, so this answers 202 with `{ sort }` at once. Ask for it again to see how it is going.

| Field | What it is |
|---|---|
| `state` | `running`, `done`, `failed` or `undone` |
| `at` | when it was asked for |
| `done`, `total` | saves judged so far, of how many |
| `left` | saves that fit nowhere, once `done` |
| `spaces` | `{ id, name, made, count }` for each Space filled. `made` when it is new |
| `undo` | whether there is a sort to take back: this one, or the one before when this filed nothing |
| `error` | why it failed. Nothing is filed then |

Spaces it makes have `auto` on. Sorting again keeps the Spaces there are, sorts only what is in none with `auto` on, and adds nothing to the others. What was taken out of a Space by hand stays out.

It answers 409 with `llm_off` without a language model, `sorting` while one is running, `too_few` under 50 saves, and `still_reading` while an import has fewer than 50 read.

## GET /api/v1/spaces/sort

The last sort, as `{ sort }`, or `null` when there was none.

## POST /api/v1/spaces/sort/undo

Takes back what the last sort that filed anything did, with the new saves since sorted into Spaces it made, and answers with `{ sort }`. A Space it made is deleted, unless you have since put something in it, saves or Spaces, or changed it.

## DELETE /api/v1/spaces/:id

Deletes the Space. Items in it are not deleted, and Spaces inside it move up to its parent (or to the top level).

## PUT /api/v1/spaces/:id/items/:itemId

Puts an item in the Space.

## DELETE /api/v1/spaces/:id/items/:itemId

Takes an item out of the Space without deleting it. The Space's tags won't add it again.
