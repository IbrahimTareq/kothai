# Backups and upgrades

Kothai backs itself up once a day and keeps the newest five copies in `data/backups`.

To change that, open **Schedule** in **Settings → Backups & data**. Choose daily, weekly or monthly, the time of day, and how many copies to keep. Each copy is as big as your whole library, so keep fewer if the disk is small. You can also turn automatic backups off there.

A backup starts within the hour after the time you choose. If the server was off, it is made when the server is back.

> [!WARNING]
> Those copies are on the same disk as your library. Download one now and then and keep it somewhere else.

## Download a backup

Go to **Settings → Backups & data** and press **Backup** beside **Download a copy**. The file holds your whole library, including images and the trash. It leaves out your account, your keys and your AI key.

If another tool backs up your files, point it at `data/backups`. Copying `data/library.db` while Kothai is running can give you a broken copy.

To download one from a script, see the [backup API](api-backup.md).

## Restore a backup

In **Settings → Backups & data**, press **Choose backup…** beside **Restore**. It replaces everything in your library. Your AI settings stay as they are.

Kothai saves the library it replaces to `data/backups` first, so you can go back if you pick the wrong file.

## Upgrading

```bash
kothai update
```

On Railway, redeploy the service. On Render, choose **Manual Deploy → Deploy latest reference**. With Docker Compose, run `docker compose pull && docker compose up -d`. Your library is kept.

**Coming from version 1?** The first start copies your library into a new file and leaves the old one alone. Kothai then asks you to create an account. If you had set `KOTHAI_PASSWORD`, enter an email and that password. If not, open the setup link at the end of the log.
