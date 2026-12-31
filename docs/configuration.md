# Configuration

You don't need to change anything here. Most settings are in the app, under **Settings**.

These environment variables are for the rest. On Railway or Render, set them on the service. On your own computer, set them in [`docker-compose.yml`](../docker-compose.yml) and start Kothai with Docker Compose.

## General

| Variable | What it does |
|---|---|
| `KOTHAI_SETUP_CODE` | The code that creates the account. Without it, Kothai makes one at each start and prints it in the log |
| `KOTHAI_RESET_PASSWORD` | Set to `1` to print a link in the log that sets a new password. Remove it afterwards |
| `KOTHAI_NETWORK_ADDRESS` | Where your phone finds Kothai on your home network, like `http://annas-macbook.local:5173`. The installer sets it if it can |
| `KOTHAI_OMDB_KEY` | A key from [OMDb](https://www.omdbapi.com/apikey.aspx), to show posters and ratings for films. Film names are sent there, and its terms allow no commercial use |
| `KOTHAI_ALLOW_PRIVATE_FETCH` | Set to `1` to save links to sites on your own network. This turns off a [security check](security.md#links-you-save), so only use it on a network you trust |
| `KOTHAI_HOME` | The folder that holds `data`, for hosts that allow only one volume |
| `KOTHAI_DATA_DIR` | The data folder itself. Wins over `KOTHAI_HOME` |
| `PORT` | The port inside the container, `5173`. With Docker, change the port mapping instead |

## AI

It is easier to [connect a service in the app](models.md). If you set any address here, Kothai ignores the services connected in the app, and Settings can't change them.

| Variable | What it does |
|---|---|
| `KOTHAI_AI_BASE_URL`, `KOTHAI_AI_API_KEY` | The address and key of an OpenAI-compatible service, used for everything |
| `KOTHAI_AI_EMBED_BASE_URL`, `KOTHAI_AI_EMBED_API_KEY` | A different service for search by meaning |
| `KOTHAI_AI_VISION_BASE_URL`, `KOTHAI_AI_VISION_API_KEY` | A different service for pictures |
| `KOTHAI_AI_SPEECH_BASE_URL`, `KOTHAI_AI_SPEECH_API_KEY` | A different service for speech |
| `KOTHAI_AI_LLM_MODEL`, `KOTHAI_AI_EMBED_MODEL`, `KOTHAI_AI_VISION_MODEL`, `KOTHAI_AI_SPEECH_MODEL` | The model to use for each. Wins over Settings |

A different service never borrows the main key. Give it its own if it needs one.
