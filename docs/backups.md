# Backups and upgrades

Your data is one SQLite database and a directory of uploads.

## Backup and restore

Because the compose file uses bind mounts, your data is an ordinary directory.

```bash
# Back up
docker compose stop
tar czf kothai-backup-$(date +%F).tar.gz data/
docker compose start

# Restore
docker compose down
rm -rf data/
tar xzf kothai-backup-2026-08-17.tar.gz
docker compose up -d
```

Stopping first matters. `library.db` runs in WAL mode, so a live database is really three files (`library.db`, `-wal`, `-shm`) that need to be copied together in a consistent state.

Any directory-based backup tool (restic, Borg, Time Machine, a NAS snapshot) can point at `./data` directly. To back up without stopping, point it at `./data/backups` instead: every file there is whole.

### Without stopping the container

Settings → **Backups & data** → *Download a copy* → *Backup*, or the endpoint directly:

```bash
curl -fO -J http://localhost:5173/api/v1/backups/now
```

Without a sign-in that answers 401. From a script, send a `full` key made in Settings → Phone & keys:

```bash
curl -fO -J -H "Authorization: Bearer $KOTHAI_KEY" http://localhost:5173/api/v1/backups/now
```

You get one `.tar.gz` holding the whole library: the database and every uploaded image. It includes the trash, which a restore brings back as trash, each item's 30 days still counted from when it was deleted. The database part uses SQLite's `VACUUM INTO`, which reads one consistent snapshot and writes a fresh, compacted file. No stopping, no three-file dance. Use it on a PaaS where you can't stop the container, or whenever you just want a copy right now.

It briefly needs free disk space equal to the database's size. Your account, sessions and keys, and the AI key are never in it.

### Automatic backups

Kothai also backs itself up, once a day, to `data/backups/`. Each one is the same file *Download backup* gives you. The newest 5 are kept, so budget about five times your library's size for them.

Settings → **Backups & data** → *Automatic backups* shows when the last one ran, lists every kept file with a *Download* link, and turns them off. Turn them off if something else already backs up `data/` (restic, a NAS snapshot), or disk space is tight.

- **It never fills the disk.** A backup that would leave less than 256 MB free is skipped, and the reason is shown in Settings.
- **Failures are shown.** If one fails, a bar across the top of Kothai says why until the next one succeeds. It retries every hour.
- **It is not off-site.** These copies live on the same disk as your library and are lost with it. Download one now and then, especially on a PaaS, where the volume has no other way out.

A restore also saves the library it replaces here (`before-restore-….tar.gz`, newest 3 kept).

### Restoring a backup

Settings → **Backups & data** → *Restore*, and choose the file. Or the endpoint directly:

```bash
curl -f -H 'Content-Type: application/octet-stream' \
  --data-binary @kothai-backup-2026-09-26.tar.gz http://localhost:5173/api/v1/restore
```

It happens while Kothai keeps running:

- **Items, spaces, chats and uploads** come from the backup.
- **Model settings stay as they are on this install**, since they describe this machine. If the backup was indexed with a different embedding model, it is indexed again in the background.
- **Your current library is saved first**, to `data/backups/before-restore-<time>.tar.gz`. Restoring the wrong file is undone by downloading that one from *Automatic backups* and restoring it.

*Restore* takes a file from *Download backup*. A tarball of `data/` made the manual way above is restored the manual way too.

A backup from version 1.4 restores too, as does the bare `.db` file earlier ones gave. That one carries no uploads, so the ones already in `data/uploads` are left alone.

A backup is also an ordinary archive: `tar -xzf kothai-backup-….tar.gz` gives you `library.db` and `uploads/`, which is exactly the `data/` directory's shape.

## Upgrading

```bash
docker compose pull
docker compose up -d
```

If you used the installer, run `kothai update` instead. Either way your data is untouched.

**From 1.4 to 2.0**, the first start copies your library into a new database and leaves the old `kothai.db` as it was. A library of 1,900 items took eight seconds. Kothai then asks for an email and password: with `KOTHAI_PASSWORD` set, that password lets you in; without it, the setup code is at the end of `kothai logs`. For a minute or two after that first start it also shrinks old thumbnails and can use up to 750 MB of memory. A restart afterwards brings it back to normal.

`kothai update` replaces the container, not the `kothai` command itself, so a command installed with 1.4 has no `reset-password`. This does the same:

```bash
docker exec kothai node apps/server/cli.ts reset-password
```
