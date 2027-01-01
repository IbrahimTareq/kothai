# Install Kothai

## On your own computer or server

You need [Docker](https://docs.docker.com/get-started/get-docker/). Then run:

```bash
curl -fsSL https://getkothai.com/install.sh | sh
```

When Kothai is running, the script opens a link. Choose an email and password, then paste an AI key or press **Skip for now**. Your library is kept in a `data` folder where you ran the command.

> [!IMPORTANT]
> Create your account before you make Kothai reachable from the internet. Until you do, anyone with your setup link can create it. If you lose the link, it is also in Kothai's log.

## On Railway

1. [Deploy the template](https://railway.com/deploy/kothai). There is nothing to fill in.
2. Open the deploy log and follow the link under **No account yet**.
3. Choose an email and password.

To update, redeploy the service, or turn on automatic updates under **Settings → Source**.

## On Render

1. [Deploy to Render](https://render.com/deploy?repo=https://github.com/IbrahimTareq/kothai). It uses a paid service with a 5 GB disk, because Render's free one can't keep your library. Check [the price](https://render.com/pricing) before you confirm.
2. Open the service's log and follow the link under **No account yet**.
3. Choose an email and password.

To update, choose **Manual Deploy → Deploy latest reference**. Render doesn't update Kothai by itself.

## Everyday commands

The script also installs a `kothai` command.

| Command | What it does |
|---|---|
| `kothai update` | Installs the latest version |
| `kothai start`, `kothai stop`, `kothai restart` | Starts, stops or restarts Kothai |
| `kothai logs` | Shows the log |
| `kothai reset-password` | Gives you a link to set a new password. Add an email for someone you invited |
| `kothai uninstall` | Removes Kothai and keeps your library |

Prefer Docker Compose? Use [`docker-compose.yml`](../docker-compose.yml). The comments in it explain each option.
