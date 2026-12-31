# Quick start

One container, no database server, nothing to sign up for. Run Ollama on your own hardware and you don't need an API key either. Point it at a hosted endpoint instead and the inference leaves your machine.

```bash
curl -fsSL https://getkothai.com/install.sh | sh
```

The script asks nothing. It starts the container, waits until it serves, then prints and opens a link. The link already holds the setup code, so what is left is an email and password, an AI key (or **Skip for now**), and your first link. Run with `--help` to see all flags. It also installs a `kothai` command into `/usr/local/bin` (or `~/.local/bin` when that's not writable) with subcommands like `start`, `stop`, `restart`, `status`, `logs`, `reset-password`, `update`, and `uninstall`. Pass `--no-shim` to skip it. You choose the password in the browser; `--password` is ignored. `kothai update` reads the port, mounts and environment back off the running container, so an API key you passed to `--key` is never copied into a file on your PATH.

On a Mac, [Colima](https://github.com/abiosoft/colima) works as well as Docker Desktop: `colima start`, then the command above. Colima shares only your home folder with its containers, so install from a folder inside it. The installer stops if Docker can't see the folder you picked; with plain `docker run` or compose nothing checks, and a library outside your home folder ends up inside Colima's virtual machine.

Everything below is what the script does, if you'd rather do it yourself.

```bash
docker run -d --name kothai \
  -p 5173:5173 \
  -v ./data:/app/data \
  --add-host=host.docker.internal:host-gateway \
  --restart unless-stopped \
  ghcr.io/ibrahimtareq/kothai:latest
```

Then find the link that creates your account in the log:

```bash
docker logs kothai
```

Or with compose. This is the same container plus the options you'll probably want later, already written out and commented:

```bash
curl -O https://raw.githubusercontent.com/IbrahimTareq/kothai/main/docker-compose.yml
docker compose up -d
```

To run models on this machine too, add the Ollama profile. It starts Ollama beside Kothai on the same network:

```bash
docker compose --profile ollama up -d
docker compose exec ollama ollama pull llama3.2:3b
docker compose exec ollama ollama pull nomic-embed-text
```

Then choose **Use Ollama** on the first screen. Kothai finds it at `http://ollama:11434/v1`, or at an Ollama on the host if the profile isn't running. See [Models & inference](models.md#ollama). There is one image; `:latest`, the version tag and `:lite` all point at it.

> [!IMPORTANT]
> **Create your account first.** Creating it takes the setup code: it is in the link the installer opens, and otherwise in Kothai's log. Whoever has the code can create the account. Do that before Kothai is reachable from anywhere else (a public hostname, a VPS, a forwarded port), and put TLS in front of it. Forgot the password? `kothai reset-password`. [security.md](security.md) has the threat model.

## Railway

1. [Deploy the template](https://railway.com/deploy/kothai). There is nothing to fill in.
2. Open the service's deploy log and copy the link under **No account yet** into your browser. It holds the setup code, so you only choose an email and password.
3. The last step of the setup shows a code for the [phone app](phone.md). On your phone already? It is a button instead.

To update, redeploy the service, or turn on automatic updates under **Settings → Source**.

## Keeping it current

Instagram and TikTok change often, and the image holds the yt-dlp that reads them. When posts stop being read, the failed job says `Kothai's post reader is out of date: update Kothai, then try again.` Run `kothai update`, or with compose `docker compose pull && docker compose up -d`.

## Build from source

Instead of pulling the published image, uncomment `build: .` in `docker-compose.yml`, then:

```bash
docker compose up -d --build
```

## Without Docker

```bash
git clone https://github.com/IbrahimTareq/kothai.git
cd kothai
corepack enable          # provides the pnpm version pinned in package.json
pnpm install
pnpm start
```

Install [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org) too, on your PATH, if you save Instagram or TikTok posts, and keep yt-dlp updated. ffmpeg reads the frames of a post's video.
