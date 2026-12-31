# Configuration

All settings are optional. The defaults are what the image ships with.

## Environment variables

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `5173` | HTTP port. Leave it alone under Docker and change the host side of the port mapping instead. |
| `KOTHAI_HOME` | *(unset)* | Root for the data path below. Useful on hosts that allow only one volume. |
| `KOTHAI_DATA_DIR` | `<app>/data` | Notes, chats, settings, uploads. |
| `KOTHAI_AI_BASE_URL` | *(unset)* | OpenAI-compatible endpoint URL, e.g. `http://ollama:11434/v1`. Serves every role unless a role has its own. |
| `KOTHAI_AI_API_KEY` | *(unset)* | Bearer token for that endpoint. Not needed for Ollama. |
| `KOTHAI_AI_VISION_BASE_URL`, `KOTHAI_AI_VISION_API_KEY` | *(unset)* | A separate endpoint and key for vision. |
| `KOTHAI_AI_EMBED_BASE_URL`, `KOTHAI_AI_EMBED_API_KEY` | *(unset)* | A separate endpoint and key for embeddings. |
| `KOTHAI_AI_SPEECH_BASE_URL`, `KOTHAI_AI_SPEECH_API_KEY` | *(unset)* | A separate endpoint and key for turning audio into text. |
| `KOTHAI_AI_LLM_MODEL`, `KOTHAI_AI_VISION_MODEL`, `KOTHAI_AI_EMBED_MODEL`, `KOTHAI_AI_SPEECH_MODEL` | *(unset)* | Pin a role's model name. Wins over Settings. |
| `KOTHAI_OMDB_KEY` | *(unset)* | A key from [omdbapi.com](https://www.omdbapi.com/apikey.aspx). With it, a film or series a save names shows its poster, IMDb rating and plot. The names go to that service, whose terms allow no commercial use. |
| `KOTHAI_SETUP_CODE` | *(made at each start)* | The code that creates the account on a new install. The installer sets one. Without it, a code is made at each start and printed in the log. Does nothing once the account exists. |
| `KOTHAI_NETWORK_ADDRESS` | *(set by the installer)* | Where other devices on your network open Kothai, like `http://annas-macbook.local:5173`. Used in the code that connects a phone when you have Kothai open at `localhost`. |
| `KOTHAI_PASSWORD` | *(unset)* | Retired. On an install that set it before 2.0, it takes the place of the setup code: enter an email and this password. After that it is ignored. |
| `KOTHAI_RESET_PASSWORD` | *(unset)* | `1` prints a one-time link to set a new password in the log at every start. For hosts with no shell; remove it once used. |
| `KOTHAI_ALLOW_PRIVATE_FETCH` | *(unset)* | Set to `1` to let link previews reach private/loopback addresses. Off by default as an SSRF guard. Enable only on a trusted network where you stash intranet links. |

A specific variable wins over `KOTHAI_HOME`, which wins over the default.

If any `*_BASE_URL` variable is set, the credential file is ignored entirely, and a role URL without its own key gets no key. See [Models & inference](models.md#per-role-endpoints).

## RAM usage

Kothai itself needs about 300 MB: in Docker, a library of 1,900 items sits at 130 to 250 MB, and goes above 400 MB for a moment while it is indexed. Models run on whatever endpoint you point it at, so their memory is that host's, not Kothai's. Saving works with every role off. Choose **Skip for now** on the first screen to run Kothai as a plain bookmark manager and connect an endpoint later. See [Models & inference](models.md).

## What lives where

| Path | Contents | Back up? |
|---|---|---|
| `./data` | `library.db`, `uploads/`, `backups/`, and `credentials.json` if you entered an API key in the app (plain text) | **Yes** |
