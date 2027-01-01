# Backup

Export data, back up and restore the library, and wipe the instance. Every route here is the owner's alone; anyone else gets `403 owner_only`.

## GET /api/v1/export

Returns `{ version: 2, exportedAt, items, spaces, chats, settings }` as one JSON file. Before 2.0 these were called `notes` and `collections`. What is in the trash is left out.

## GET /api/v1/backups/now

Returns the whole library as a `.tar.gz`: a hot snapshot of the database (`library.db`) and every uploaded file (`uploads/…`), what is in the trash included. Safe while Kothai is running. Neither your sign-in nor any credential is in it.

## POST /api/v1/restore

Replaces the library with a backup's. Send the file itself as the body, with `Content-Type: application/octet-stream`. Takes a `.tar.gz` from `GET /api/v1/backups/now`, or a bare `.db` from older versions (which leaves the uploads on disk alone).

Replaces items, spaces, chats and uploads. Model settings and people stay as they are on this install. Each person's chats come back to them; those of someone who is no longer here are left out. The library being replaced is first saved to `data/backups/before-restore-<time>.tar.gz`.

Returns `{ restored: { items, spaces, chats }, savedAs }`. What was in the backup's trash comes back as trash, and is not counted in `items`. Answers `400` (`bad_backup`) for a file that is not a backup or holds a damaged database, with nothing replaced; `409` while another restore or backup is running; `415` without the octet-stream content type.

## GET /api/v1/backups

Lists the backups kept in `data/backups`: `{ enabled, every, weekday, time, keep, files: [{ name, kind, at, size }], failure }`. `kind` is `daily` for any automatic backup, however often they are made, or `before-restore` or `before-merge`; `failure` is why the last automatic backup did not happen (`{ at, error }`), or `null`.

## PATCH /api/v1/backups

Changes the automatic backup. Send only what changes. Answers the same shape as `GET`.

| Field | |
|---|---|
| `enabled` | `true` or `false` |
| `every` | `day`, `week` or `month` (made on the 1st) |
| `weekday` | For a weekly backup: `0` (Sunday) to `6` |
| `time` | `{ "hour": 3, "zone": "Europe/London" }`: the hour, `0` to `23`, and the time zone it is in |
| `keep` | How many automatic backups to keep, `1` to `100`. Older ones are deleted when the next is made |

## GET /api/v1/backups/:name

Downloads one kept backup. Only a name from the listing is served.

## POST /api/v1/wipe

<TypeTable
  type={{
    confirm: {
      description: 'Must be exactly the string DELETE',
      type: 'string',
      required: true,
    },
  }}
/>

Permanently deletes all data, the trash and everyone's chats included. People and their keys stay. The fixed confirmation string guards against accidental wipes.
