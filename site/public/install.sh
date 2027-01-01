#!/bin/sh
# Kothai installer — https://github.com/IbrahimTareq/kothai
#
# Runs the container, waits until it actually serves, opens the browser on a link
# that already holds the setup code. It asks nothing: the account and the AI key
# are entered in the browser, where a pasted key does not end up in your shell
# history.
#
# What it will not do is guess about your data — an existing container is
# reported, never replaced, unless you say --replace.
#
#   curl -fsSL https://getkothai.com/install.sh | sh
#   curl -fsSL https://getkothai.com/install.sh | sh -s -- --port 8080
set -eu

IMAGE=ghcr.io/ibrahimtareq/kothai
TAG=latest
NAME=kothai
PORT=5173
DIR=
DATA=
LOCAL=0
REPLACE=0
SHIM=1
ENDPOINT=
APIKEY=
IGNORED=0

die() { printf '\n  %s\n\n' "$1" >&2; exit 1; }
say() { printf '  %s\n' "$1"; }

usage() {
  cat <<'USAGE'
  Kothai installer

    --port N          host port to serve on (default 5173)
    --dir PATH        where your data lives (default: current directory,
                      or with --replace the folder already in use)
    --name NAME       container name (default kothai)
    --lite            accepted and ignored: there is one image now
    --endpoint URL    OpenAI-compatible endpoint (Ollama, OpenAI, OpenRouter...)
    --key KEY         API key for that endpoint, if it needs one
    --password VALUE  accepted and ignored: you choose one in the browser
    --replace         remove an existing container of the same name first
    --no-shim         skip installing the `kothai` command
    --tag TAG         image tag (default latest)
    -h, --help        this

  Running models on this machine means Ollama: install it, and the first screen
  offers it.
USAGE
  exit 0
}

while [ $# -gt 0 ]; do
  case $1 in
    --port) PORT=${2:?--port needs a value}; shift 2 ;;
    --dir) DIR=${2:?--dir needs a value}; shift 2 ;;
    --name) NAME=${2:?--name needs a value}; shift 2 ;;
    --tag) TAG=${2:?--tag needs a value}; shift 2 ;;
    --endpoint) ENDPOINT=${2:?--endpoint needs a value}; shift 2 ;;
    --key) APIKEY=${2:?--key needs a value}; shift 2 ;;
    --password) : "${2:?--password needs a value}"; IGNORED=1; shift 2 ;;
    --lite) shift ;;
    --local) LOCAL=1; shift ;;
    --replace) REPLACE=1; shift ;;
    --no-shim) SHIM=0; shift ;;
    -h|--help) usage ;;
    *) die "unknown option: $1  (--help for the list)" ;;
  esac
done

case $PORT in ''|*[!0-9]*) die "--port must be a number, got: $PORT" ;; esac
# Docker's own rule. Also what makes it safe to embed in the generated shim.
case $NAME in
  ''|*[!a-zA-Z0-9_.-]*) die "--name must be letters, digits, _ . or -, got: $NAME" ;;
esac
[ "$LOCAL" = 1 ] && die "On-device models were removed in v2. Install Ollama and pick it during setup: https://getkothai.com/docs/how-it-works/models"

# ---- the banner -----------------------------------------------------------
# Embedded rather than fetched: this script is the entire download, and a second
# request for decoration is a second thing that can hang, 404 or arrive empty.
#
# The blocks are U+2593, so this only prints where the locale says the terminal
# can render them. Everywhere else it prints nothing — a wall of mojibake is worse
# than no banner at all.
banner() {
  case ${LC_ALL:-${LC_CTYPE:-${LANG:-}}} in
    *[Uu][Tt][Ff]8*|*[Uu][Tt][Ff]-8*) ;;
    *) return 0 ;;
  esac
  printf '\n'
  cat <<'ART'
  ▓   ▓  ▓▓▓  ▓▓▓▓▓ ▓   ▓  ▓▓▓  ▓▓▓
  ▓  ▓  ▓   ▓   ▓   ▓   ▓ ▓   ▓  ▓
  ▓▓▓   ▓   ▓   ▓   ▓▓▓▓▓ ▓▓▓▓▓  ▓
  ▓  ▓  ▓   ▓   ▓   ▓   ▓ ▓   ▓  ▓
  ▓   ▓  ▓▓▓    ▓   ▓   ▓ ▓   ▓ ▓▓▓
ART
}

banner

[ "$IGNORED" = 0 ] || say "--password is ignored now: you choose an email and password in the browser."

command -v docker >/dev/null 2>&1 || die "Docker is not installed — https://docs.docker.com/get-docker/"
docker info >/dev/null 2>&1 || die "Docker is installed but not running — start it and try again."

if docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
  [ "$REPLACE" = 1 ] || die "A container named '$NAME' already exists. Re-run with --replace to recreate it (your data is left alone), or use --name for a second install."
  # The folder it was run from used to be taken instead, and replacing from
  # anywhere else started an empty library. Only a folder on this machine counts:
  # with none, stop before the old container is gone.
  if [ -z "$DIR" ]; then
    DATA=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/data"}}{{if eq .Type "bind"}}{{.Source}}{{end}}{{end}}{{end}}' "$NAME")
    [ -n "$DATA" ] || die "Cannot tell which folder '$NAME' keeps its library in, so nothing was changed. 'kothai update' keeps it as it is; to start in another folder, add --dir."
  fi
  say "Removing the existing '$NAME' container — your data is left alone."
  docker rm -f "$NAME" >/dev/null
fi

# Until someone creates the account, whoever has this code can. Passed to the
# container and put in the link below, so nobody has to find it in a log.
CODE=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')

[ -n "$DATA" ] || DATA=${DIR:-$(pwd)}/data
mkdir -p "$DATA" || die "Cannot write to $DATA"
# Docker takes a relative path for the name of a volume, and refuses it.
DATA=$(cd "$DATA" && pwd)

# What a phone on the same Wi-Fi calls this computer, for the code that connects
# one: this script opens Kothai at localhost, which a phone cannot. The name and
# never the number, which the router changes, and the phone would lose Kothai
# weeks later. Nothing where no name is announced; Settings then asks for one.
network_name() {
  if command -v scutil >/dev/null 2>&1; then
    n=$(scutil --get LocalHostName 2>/dev/null) || return 0
  elif systemctl is-active --quiet avahi-daemon 2>/dev/null; then
    n=$(hostname); n=${n%%.*}
  else
    return 0
  fi
  [ -z "$n" ] || echo "$n.local"
}

# host.docker.internal is the host on Docker Desktop already; on Linux only this
# makes it so, and without it Kothai could not reach a host Ollama.
set -- run -d --name "$NAME" --restart unless-stopped -p "$PORT:5173" -v "$DATA:/app/data" \
  --add-host=host.docker.internal:host-gateway
[ -z "$ENDPOINT" ] || set -- "$@" -e "KOTHAI_AI_BASE_URL=$ENDPOINT"
[ -z "$APIKEY" ] || set -- "$@" -e "KOTHAI_AI_API_KEY=$APIKEY"
set -- "$@" -e "KOTHAI_SETUP_CODE=$CODE"
NETWORK_NAME=$(network_name)
[ -z "$NETWORK_NAME" ] || set -- "$@" -e "KOTHAI_NETWORK_ADDRESS=http://$NETWORK_NAME:$PORT"
set -- "$@" "$IMAGE:$TAG"

say ""
say "Pulling $IMAGE:$TAG"
docker "$@" >/dev/null || die "docker run failed. If the port is taken, try --port with a different number."

# Colima shares only the home folder with its machine. Elsewhere the container
# gets an empty folder of the same name in there: Kothai runs, and the library is
# not where you were told it is, not in your backups, and gone with Colima.
if docker exec "$NAME" touch /app/data/.install-check 2>/dev/null; then
  if [ -e "$DATA/.install-check" ]; then
    docker exec "$NAME" rm /app/data/.install-check
  else
    docker rm -f "$NAME" >/dev/null
    die "Docker cannot see $DATA on this machine, so your library would not be saved there. Run this again from a folder in your home folder, or with --dir $HOME/kothai"
  fi
fi

# ---- the `kothai` command -------------------------------------------------
# Generated rather than downloaded, so it carries this install's container name
# and nothing else. Deliberately no credentials: `kothai update` recovers the
# port, mounts and environment from the running container itself, so an API key
# passed to --key never gets copied into a file on PATH.
write_shim() {
  cat > "$1" <<SHIM_HEAD
#!/bin/sh
# kothai — generated by the Kothai installer. Safe to delete.
set -eu
NAME=$NAME
SHIM_HEAD
  cat >> "$1" <<'SHIM_BODY'
IMAGE=ghcr.io/ibrahimtareq/kothai

die() { printf '\n  %s\n\n' "$1" >&2; exit 1; }
exists() { docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null || echo false)" = true ]; }
# HostConfig, not NetworkSettings: that one is empty while the container is
# stopped, and `kothai update` then moved an install on another port to 5173.
port() { docker inspect -f '{{(index (index .HostConfig.PortBindings "5173/tcp") 0).HostPort}}' "$NAME" 2>/dev/null || echo 5173; }
# Matched on destination, never on position: Docker lists the mounts in its own
# order, and containers from before v2 also carry a models mount — taking the
# first one calls the weights directory your data.
datadir() { docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/data"}}{{.Source}}{{end}}{{end}}' "$NAME" 2>/dev/null; }

wait_up() {
  i=0
  while [ "$i" -lt 60 ]; do
    curl -fsS "http://127.0.0.1:$1/api/health" >/dev/null 2>&1 && return 0
    i=$((i + 1)); sleep 2
  done
  return 1
}

command -v docker >/dev/null 2>&1 || die "Docker is not installed."

case ${1:-help} in
  start)
    exists || die "No '$NAME' container. Re-run the installer to create one."
    running && { printf '  Already running — http://localhost:%s\n' "$(port)"; exit 0; }
    docker start "$NAME" >/dev/null
    p=$(port); wait_up "$p" || die "Started, but it never answered. Try: kothai logs"
    printf '  Ready — http://localhost:%s\n' "$p" ;;
  stop)
    running || die "'$NAME' is not running."
    docker stop "$NAME" >/dev/null; printf '  Stopped.\n' ;;
  restart)
    exists || die "No '$NAME' container."
    docker restart "$NAME" >/dev/null
    p=$(port); wait_up "$p" || die "Restarted, but it never answered. Try: kothai logs"
    printf '  Ready — http://localhost:%s\n' "$p" ;;
  status)
    exists || { printf '  Not installed.\n'; exit 1; }
    p=$(port)
    if running; then
      printf '  Running   http://localhost:%s\n' "$p"
      if curl -fsS "http://127.0.0.1:$p/api/health" >/dev/null 2>&1; then
        printf '  Serving   yes\n'
      else
        printf '  Serving   not yet — still starting, or check: kothai logs\n'
      fi
    else
      printf '  Stopped   start it with: kothai start\n'
    fi
    printf '  Image     %s\n' "$(docker inspect -f '{{.Config.Image}}' "$NAME")"
    printf '  Data      %s\n' "$(datadir)" ;;
  logs)
    exists || die "No '$NAME' container."
    shift; docker logs "$@" "$NAME" ;;
  reset-password)
    exists || die "No '$NAME' container."
    # The link names the port inside the container; this one is the host's.
    shift; docker exec "$NAME" node apps/server/cli.ts reset-password "$@" | sed "s#http://localhost:[0-9]*#http://localhost:$(port)#" ;;
  update)
    exists || die "No '$NAME' container. Re-run the installer to create one."
    # Everything is read back off the container, so nothing had to be stored.
    img=$(docker inspect -f '{{.Config.Image}}' "$NAME")
    p=$(port)
    restart=$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$NAME")
    mounts=$(docker inspect -f '{{range .Mounts}}{{.Source}}:{{.Destination}}{{println}}{{end}}' "$NAME")
    envs=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$NAME" | grep -E '^(KOTHAI_|PORT=)' || true)
    printf '  Pulling %s…\n' "$img"
    docker pull "$img" >/dev/null || die "Pull failed."
    docker rm -f "$NAME" >/dev/null
    # Added whether or not the old container had it, so an install made before
    # the installer passed it can reach a host Ollama after its next update.
    set -- run -d --name "$NAME" --restart "${restart:-unless-stopped}" -p "$p:5173" \
      --add-host=host.docker.internal:host-gateway
    # One per line, split on newlines only and never globbed: a data directory
    # or password with a space in it used to come apart here, after the old
    # container was already removed.
    set -f; IFS='
'
    for m in $mounts; do set -- "$@" -v "$m"; done
    for e in $envs; do set -- "$@" -e "$e"; done
    unset IFS; set +f
    set -- "$@" "$img"
    docker "$@" >/dev/null || die "Could not recreate the container. Your data directory is untouched."
    wait_up "$p" || die "Updated, but it never answered. Try: kothai logs"
    printf '  Updated — http://localhost:%s\n' "$p" ;;
  uninstall)
    # The data directory is never touched: that is the whole archive.
    if exists; then
      d=$(datadir)
      docker rm -f "$NAME" >/dev/null
      printf '  Removed the container. Your data is still in %s\n' "$d"
    else
      printf '  No container to remove.\n'
    fi
    printf '  Delete this command with: rm %s\n' "$0" ;;
  -h|--help|help)
    cat <<'USAGE'
  kothai start | stop | restart | status | logs | reset-password | update | uninstall

    start       start it (and wait until it serves)
    stop        stop it
    restart     restart it
    status      is it running, and where
    logs        docker logs — takes -f, --tail N, etc.
    reset-password  print a one-time link to set a new password; takes an
                email, for someone you invited
    update      pull the newest image and recreate, keeping your settings
    uninstall   remove the container; your data directory is left alone
USAGE
    ;;
  *) die "unknown command: $1  (kothai help)" ;;
esac
SHIM_BODY
  chmod 0755 "$1"
}

install_shim() {
  [ "$SHIM" = 1 ] || return 0
  # Never prompt for a password: piped into sh, a sudo prompt appears with no
  # context and no way to tell what is asking. Use a writable directory, or a
  # sudo that needs no password, or fall back to the user's own bin.
  if [ -w /usr/local/bin ] 2>/dev/null; then
    write_shim /usr/local/bin/kothai && say "Installed the 'kothai' command."
  elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    tmp=$(mktemp) && write_shim "$tmp" && sudo install -m 0755 "$tmp" /usr/local/bin/kothai && rm -f "$tmp" \
      && say "Installed the 'kothai' command."
  else
    mkdir -p "$HOME/.local/bin" && write_shim "$HOME/.local/bin/kothai" \
      && say "Installed the 'kothai' command to ~/.local/bin." \
      && case ":${PATH}:" in
        *":$HOME/.local/bin:"*) : ;;
        *) say "That is not on your PATH — add it, or run it as ~/.local/bin/kothai." ;;
      esac
  fi
}

# Best-effort, and never fatal: the URL is printed either way, and a headless
# box has nothing to open. Backgrounded so a slow-launching browser cannot hold
# up the installer's own exit.
open_browser() {
  if command -v open >/dev/null 2>&1; then
    open "$1" >/dev/null 2>&1 &
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$1" >/dev/null 2>&1 &
  fi
  return 0
}

say "Waiting for it to come up…"
i=0
while [ "$i" -lt 60 ]; do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    url="http://localhost:$PORT"
    say ""
    # --replace over a library that has its account needs no code.
    if curl -fsS "http://127.0.0.1:$PORT/api/v1/info" 2>/dev/null | grep -q '"setupNeeded":true'; then
      url="$url/#setup=$CODE"
      say "Ready. Open this to create your account:"
      say "$url"
    else
      say "Ready — $url"
    fi
    install_shim || true
    open_browser "$url"
    say ""
    exit 0
  fi
  i=$((i + 1))
  sleep 2
done

# A wait loop that reports only "timed out" sends you diagnosing the wrong
# thing, so hand over the container's own logs.
printf '\n  It did not answer within two minutes. Container logs:\n\n' >&2
docker logs --tail 40 "$NAME" >&2 || true
exit 1
