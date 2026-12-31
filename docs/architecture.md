# Architecture

One Node process serves the web app and the API on one port. The server has no framework, no ORM and no build step.

## Saving

A save is written straight away with a guessed title and type, so the card appears at once. A job list in the database then fetches the page, labels it and indexes it. Each step saves its result before the next one starts, so a restart carries on where it stopped.

If a model is off or unreachable, the card keeps what it has. Kothai tries again if that may help, and shows the failure in Settings if not.

## Storage

Everything but uploaded files is in one SQLite file, `data/library.db`. Only `apps/server/core/db/` contains SQL, and `pnpm test` checks that.

Each item is cut into passages. A full-text index covers them, and so do vectors when there is an embedding model.

## Finding

The library finds items by words. Every word has to match, and results are newest first.

Ask finds passages by words and by meaning, then merges the two lists by rank. The language model gets at most 12,000 characters of those passages, with no more than three from one item. A question about a single save uses [all of its text](api-ask.md) when it fits.
