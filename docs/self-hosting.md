# Quick start

One container, no database server, no account. Run Ollama on your own hardware and you don't need an API key either. Point it at a hosted endpoint instead and the inference leaves your machine, as does anything you send through [Telegram capture](telegram.md) once you connect it.

```bash
curl -fsSL https://getkothai.com/install.sh | sh
```

The script starts the container, waits until it serves, and prints the URL. Run with `--help` to see all flags. It also installs a `kothai` command into `/usr/local/bin` (or `~/.local/bin` when that's not writable) with subcommands like `start`, `stop`, `restart`, `status`, `logs`, `reset-password`, `update`, and `uninstall`. Pass `--no-shim` to skip it. It never prompts for a password. `kothai update` reads the port, mounts and environment back off the running container, so an API key you passed to `--key` is never copied into a file on your PATH.

Everything below is what the script does, if you'd rather do it yourself.

```bash
docker run -d --name kothai \
  -p 5173:5173 \
  -v ./data:/app/data \
  --restart unless-stopped \
  ghcr.io/ibrahimtareq/kothai:latest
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

Pick Ollama during setup. Kothai finds it at `http://ollama:11434/v1`, or at an Ollama on the host if the profile isn't running. See [Models & inference](models.md#ollama). There is one image; `:latest`, the version tag and `:lite` all point at it.

> [!IMPORTANT]
> **Create your account first.** A new install prints a one-time link in its log (`kothai logs`) that creates the account; until then, whoever opens it first gets the account. Do that before Kothai is reachable from anywhere else (a public hostname, a VPS, a forwarded port), and put TLS in front of it. Forgot the password? `kothai reset-password`. [security.md](security.md) has the threat model.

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
