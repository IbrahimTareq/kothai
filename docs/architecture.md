# Architecture

One Node process serves both the built client and the JSON API on a single port. No framework, no ORM, no build step on the server.

## The two-phase save

**Phase one** runs inside the request. It writes the note using heuristic guesses for type and title. The response returns immediately.

**Phase two** runs from a job list kept in the database: fetch the page, pull out what a new save names from its text and pictures, label it, index it. Each step saves its result and queues the next as one change, so a server killed halfway through an import of thousands carries on where it stopped. Pages are fetched four at a time, Instagram one, AI four (one for Ollama).

What this buys:

- The UI never blocks on a model
- Failure degrades (the heuristic version stays in place), is tried again if it may pass, and is shown in Settings if not
- Models can be absent entirely

## Storage

SQLite through `node:sqlite`. One file: `data/library.db`. Only `apps/server/core/db/` contains SQL, and `pnpm test` checks that.

Nothing is kept in memory between requests: every read is a query. Each item is also cut into passages, which a full-text index covers and, with an embedding model, vectors.

A library from 1.4 or before (`data/kothai.db`) is moved into the new file at the first start. The old file is only read, and the new one takes its name after every item has been compared with the original, so if anything goes wrong the previous version still works.

## Retrieval

Both searches read the same passages: one for an item's title, summary, caption, author, address and tags, one for your own note, one for what its picture shows, and one for every 1,200 characters or so of its text. They are written in the same change as the save, so an item can be found by its words at once.

- **The board** finds by words. Every word has to be somewhere in the item, and the last one matches as it is typed. Chinese, Japanese, Thai, Lao and Khmer are matched as plain text, since they put no spaces between words. Results stay newest first.
- **Ask** finds passages by any of the question's words, leaving out common ones, and by meaning when there is an embedding model. The two lists are merged by rank.

The language model gets up to 12,000 characters of those passages, at most three from one item, and nothing else.
