# Spaces

Manage Spaces and what is in them.

## GET /api/v1/spaces

Returns `{ spaces }`, each with its `itemIds`, `count`, `tags`, `covers` (its newest few items) and `canvas`.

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
    parentId: {
      description: 'Move the Space inside another. null moves it to the top level',
      type: 'string | null',
    },
  }}
/>

On create or update, a `parentId` that is not a Space id, is the Space itself, or is a Space inside it answers 400.

## DELETE /api/v1/spaces/:id

Deletes the Space. Items in it are not deleted, and Spaces inside it move up to its parent (or to the top level).

## PUT /api/v1/spaces/:id/items/:itemId

Puts an item in the Space.

## DELETE /api/v1/spaces/:id/items/:itemId

Takes an item out of the Space without deleting it. The Space's tags won't add it again.
