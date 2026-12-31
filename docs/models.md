# Connect an AI service

AI is optional. Kothai runs no models itself, so you connect a service you have a key for, or Ollama on your own computer.

Paste a key on the first screen, or later in **Settings → AI**. Kothai works out which service it belongs to, tests it and picks the models.

| Service | Titles, tags and answers | Pictures | Search by meaning | Transcripts |
|---|---|---|---|---|
| **OpenAI** | Yes | Yes | Yes | Yes |
| **OpenRouter** | Yes | Yes | Yes | Yes |
| **Google Gemini** | Yes | Yes | Yes | No |
| **Claude** | Yes | Yes | No | No |
| **Ollama** | Yes | Yes | Yes | No |

If your service can't do something, choose **Add a service** beside it in **Settings → AI** and use a second service for just that part. Without one, Kothai still works. Ask finds saves by their words only, and podcasts have no transcript.

To change a model or use another OpenAI-compatible service, open **Settings → AI → Advanced**.

## Ollama

With Ollama the models run on your own computer, and nothing is sent to an AI service.

1. Install [Ollama](https://ollama.com/download).
2. Download the models:

```bash
ollama pull llama3.2:3b && ollama pull nomic-embed-text && ollama pull llama3.2-vision
```

3. In Kothai, choose **Use Ollama** on the first screen or in **Settings → AI**.

If Kothai can't find it, see [Troubleshooting](troubleshooting.md#kothai-cant-find-ollama). Ollama is too slow to be useful on Railway or Render, so use a hosted service there.

## Speech

Podcasts, audio files and videos without captions need a service that turns speech into text. OpenAI costs about $0.27 for an hour of audio. **Settings → AI → Usage** lists what you have used.

YouTube blocks many cloud servers. If yours is one of them, a video without captions may keep only its title and description.

## Default models

| Service | Language | Search by meaning | Pictures | Speech |
|---|---|---|---|---|
| **OpenAI** | gpt-6-luna | text-embedding-3-small | gpt-6-luna | gpt-transcribe |
| **OpenRouter** | openai/gpt-6-luna | openai/text-embedding-3-small | openai/gpt-6-luna | openai/gpt-transcribe |
| **Google Gemini** | gemini-3.5-flash-lite | gemini-embedding-2 | gemini-3.5-flash-lite | none |
| **Claude** | claude-haiku-5-5 | none | claude-haiku-5-5 | none |
| **Ollama** | llama3.2:3b | nomic-embed-text | llama3.2-vision | none |

## Upgrading from version 1

Kothai no longer runs models inside its container. Your saves are all still there, but Ask finds them by words only until you connect a service. Kothai then indexes your library once in the background. You can delete the old `models` folder.
