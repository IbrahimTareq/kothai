# Troubleshooting

## Health

The container ships a healthcheck:

```bash
docker inspect -f '{{.State.Health.Status}}' kothai
```

It reports **liveness, not model readiness**. The container is `healthy` as soon as the HTTP server answers, whether or not an AI endpoint is reachable. For AI state, use the API:

```bash
curl -s localhost:5173/api/v1/status
```

## Common issues

<Accordions>
<Accordion title="It asks for a setup code">
Nobody has created an account on this install yet. That includes an install from before 2.0 that had no password. The code is at the end of Kothai's log, inside a link you can open:

```bash
kothai logs
```

or `docker logs kothai`. On Railway, look at the deploy log. A restart prints a new code, so use the newest one. After five wrong codes, wait 15 minutes or restart.
</Accordion>

<Accordion title="On Railway, the library is empty after an update">
Your saves are still on the volume, in a folder Kothai no longer looks in. Railway stopped reading `railway.toml`, which pointed at it, on 1 January 2027. Set the variable `KOTHAI_HOME` to `/app/data` on the service and deploy again.
</Accordion>

<Accordion title="Ollama unreachable from Docker">
`localhost` inside the Kothai container is the container itself, not your machine. Kothai looks for Ollama at two addresses and uses whichever answers:

- `http://ollama:11434/v1`, the service `docker compose --profile ollama` starts.
- `http://host.docker.internal:11434/v1`, an Ollama on the host. The installer and both compose files map this name on Linux. If you start the container with your own `docker run`, add `--add-host=host.docker.internal:host-gateway`. On Linux, Ollama must also listen beyond loopback (`OLLAMA_HOST=0.0.0.0`). On a Mac with Colima it needs nothing.

Running Kothai without Docker, neither address exists. Enter `http://localhost:11434/v1` in **Settings → AI → Advanced** instead.
</Accordion>

<Accordion title="Ask says Keyword search only">
There is no embedding model, or Kothai is still indexing your library for a new one. Claude can't embed, so with Claude for chat, choose **Add search by meaning** in Settings → AI. After an upgrade from on-device models, connect one in Settings and Kothai indexes your library once.
</Accordion>

<Accordion title="Search no longer finds part of a word">
Search matches whole words, and the last one from its start: "book" finds "bookshelf" but not "Facebook". Symbols are not matched, so "C++" is searched as "c".
</Accordion>

<Accordion title="Permission denied writing to data">
The entrypoint repairs ownership at startup, but only when it starts as root. If you pass `--user`, make sure that user owns `./data` on the host.
</Accordion>

<Accordion title="Port already in use">
Change the host side of the mapping in `docker-compose.yml`, e.g. `"8080:5173"`. Don't set `PORT` for this: it moves the port inside the container and the mapping stops reaching it.
</Accordion>
</Accordions>
