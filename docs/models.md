# Models & inference

Kothai runs no models itself. Every role calls an OpenAI-compatible endpoint: a hosted one (OpenAI, Gemini, OpenRouter, Claude) or one you run (Ollama, llama.cpp, vLLM).

## The four roles

| Role | Powers | When it's off |
|---|---|---|
| **Language** | Classification, titles, tags, Ask answers | Notes keep their heuristic title; Ask is disabled |
| **Embedding** | Finding by meaning in Ask | Ask finds by words only |
| **Vision** | Reading the pictures and video frames of new saves, questions about a picture in Ask | Pictures are saved but not read |
| **Speech** | Turning podcasts, audio files and videos without captions into text | Podcasts keep their show notes, with no transcript |

All four are optional. With every role off, Kothai is a working bookmark manager on about 300 MB.

## Connecting an endpoint

Paste a key on the first screen, or later in **Settings → AI**. Kothai knows whose key it is by how it starts, makes one small test call, picks the models and says what works:

| Key starts with | Service | Search by meaning | Speech |
|---|---|---|---|
| `sk-proj-`, `sk-svcacct-` | OpenAI | Yes | Yes |
| `AIza`, `AQ.` | Google Gemini | Yes | No |
| `sk-or-` | OpenRouter | Yes | Yes |
| `sk-ant-` | Claude | No, see [Claude](#claude) | No |
| anything else | Kothai asks which service | | |

A key Kothai doesn't recognise is sent nowhere until you say whose it is. If a key is refused or its account is out of credit, nothing is saved and the service you had keeps working.

**Settings → AI → Advanced** has the rest: an address of your own (llama.cpp, vLLM, LM Studio), a separate service for search, pictures or speech, and the model names. Clear a name to switch that role off. A new key for the same service keeps the names you chose.

A key entered in the app is kept in `data/credentials.json`, outside the database but in plain text, so any backup of `data/` carries it.

Or set it by environment variable:

```bash
KOTHAI_AI_BASE_URL=http://localhost:11434/v1
KOTHAI_AI_API_KEY=…        # not needed for Ollama
```

## Per-role endpoints

By default one endpoint serves every role. Vision, embedding and speech can each point somewhere else, for example chat on Claude and embeddings on OpenAI:

| Variable | Role |
|---|---|
| `KOTHAI_AI_BASE_URL`, `KOTHAI_AI_API_KEY` | Language, and the others unless they have their own |
| `KOTHAI_AI_VISION_BASE_URL`, `KOTHAI_AI_VISION_API_KEY` | Vision |
| `KOTHAI_AI_EMBED_BASE_URL`, `KOTHAI_AI_EMBED_API_KEY` | Embedding |
| `KOTHAI_AI_SPEECH_BASE_URL`, `KOTHAI_AI_SPEECH_API_KEY` | Speech |
| `KOTHAI_AI_LLM_MODEL`, `KOTHAI_AI_VISION_MODEL`, `KOTHAI_AI_EMBED_MODEL`, `KOTHAI_AI_SPEECH_MODEL` | Model names, instead of picking them in Settings |

Three rules, each there so a key never reaches a host you didn't choose:

- If any `*_BASE_URL` variable is set, the credential file is ignored entirely. The environment is the whole configuration.
- A role URL set without its own key gets no key. It does not borrow the shared one.
- A model name set by environment wins over Settings, and Settings shows it read-only.

When the environment sets the endpoint, Settings shows it but can't change it. Change the variables and restart instead.

## Speech

OpenAI and OpenRouter turn speech into text, so a key from either switches it on. Claude, Gemini and Ollama have no such endpoint: with one of those, choose **Add a service** beside Transcripts in **Settings → AI**.

OpenAI's `gpt-transcribe` costs $0.0045 a minute, about $0.27 an hour of audio. Groq's `whisper-large-v3-turbo` costs about $0.04 an hour: open **Advanced**, choose **Change** beside Transcripts and enter `https://api.groq.com/openai/v1` with a Groq key. Any endpoint that answers `POST /audio/transcriptions` works. Every call is listed in **Settings → AI → Usage**.

A YouTube video with no captions has its sound downloaded and transcribed the same way. YouTube refuses many cloud servers, so on one of those such a video may keep only its title and description. Videos with captions use YouTube's own, which cost nothing.

## Claude

Claude reads, labels and describes, but Anthropic has no embeddings endpoint, so it can't search by meaning. Ask finds by words only until you add a key from another service for just that part. Kothai offers this right after you connect Claude, and in Settings. The same holds when `KOTHAI_AI_BASE_URL` is `https://api.anthropic.com/v1`: embeddings stay off until `KOTHAI_AI_EMBED_BASE_URL` is set.

Claude Max, Ultra and Team plans include monthly API credits, which a key can use. Claim them on claude.ai under **Settings → Billing**, then make the key in the Console organisation you linked. Pro has none.

## Remote defaults

The models Kothai picks for each service. You can change them in **Settings → AI → Advanced**.

| Provider | Language | Embedding | Vision | Speech |
|---|---|---|---|---|
| **OpenAI** | gpt-6-luna | text-embedding-3-small | gpt-6-luna | gpt-transcribe |
| **OpenRouter** | openai/gpt-6-luna | openai/text-embedding-3-small | openai/gpt-6-luna | openai/gpt-transcribe |
| **Google Gemini** | gemini-3.5-flash-lite | gemini-embedding-2 | gemini-3.5-flash-lite | none |
| **Claude** | claude-haiku-5-5 | none | claude-haiku-5-5 | none |
| **Ollama** | llama3.2:3b | nomic-embed-text | llama3.2-vision | none |

Each is a small, cheap model of its service. With an Ollama that doesn't have these, Kothai uses suitable models it does have, and names the `ollama pull` command for what is missing.

OpenAI switches off gpt-4o-mini and gpt-4.1-mini, the defaults before 2.0, on 14 January 2027. An install still using them is moved to gpt-6-luna when it starts. A name pinned by an environment variable is yours to change.

## Ollama

To keep inference on your own machine, add Ollama to the compose file:

```bash
docker compose --profile ollama up -d
docker compose exec ollama ollama pull llama3.2:3b
docker compose exec ollama ollama pull nomic-embed-text
```

Then choose **Use Ollama** on the first screen, or in Settings. Kothai tries `http://ollama:11434/v1`, the compose service, then `http://host.docker.internal:11434/v1`, an Ollama on the host, and uses whichever answers. For an Ollama anywhere else, enter its address in **Settings → AI → Advanced**. The installer's `--local` flag no longer installs anything: it exits and points here. Install Ollama yourself, or use the compose profile above. Ollama runs on CPU as it stands; for an NVIDIA GPU add a device reservation, per Ollama's Docker docs. If Kothai can't reach it, see [Troubleshooting](troubleshooting.md).

## Railway

On Railway, use a hosted endpoint. Railway has no GPUs, and a model on its shared CPU takes close to a minute to tag a single note, and captioning images there is impractical. If you want nothing to leave your own machines, self-host Kothai and run Ollama on your own hardware instead.

## Upgrading from on-device models

Earlier versions ran models inside the container. That is gone. An upgraded install keeps every note and opens with a banner. Ask finds by words only until you connect an embeddings endpoint and Kothai has embedded your library once in the background. If the endpoint drops out partway, that resumes when it recovers. An item the endpoint refuses is still found by its words. You can delete `./models`.

If you installed with the old installer's `--endpoint` flag, the endpoint is set by `KOTHAI_AI_BASE_URL`, and Settings can't add another. To embed somewhere else, set `KOTHAI_AI_EMBED_BASE_URL` and `KOTHAI_AI_EMBED_MODEL` (plus `KOTHAI_AI_EMBED_API_KEY` if it needs one) and recreate the container.
