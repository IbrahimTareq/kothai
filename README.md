
<div align="center">

<img src="public/logo.svg" alt="Kothai" width="120">

### Save now. Remember later.

A self-hosted library for everything you save, that any AI can use.

[Documentation](https://getkothai.com/docs/getting-started/what-is-kothai) · [Quick start](#quick-start) · [API](https://getkothai.com/docs/reference/api/api-auth)

[![release](https://img.shields.io/github/v/tag/IbrahimTareq/kothai?filter=v*&style=flat-square&label=release&labelColor=1a1a1a&color=blue)](https://github.com/IbrahimTareq/kothai/releases)
[![image](https://img.shields.io/badge/ghcr.io-kothai-2496ed?style=flat-square&logo=docker&logoColor=white&labelColor=1a1a1a)](https://github.com/IbrahimTareq/kothai/pkgs/container/kothai)
[![license](https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square&labelColor=1a1a1a)](LICENSE)

</div>

---

Paste a link and Kothai turns it into a card with a title, a summary and tags. Later, search for any word in it, or ask a question and get an answer from what you saved, with links back to the source.

- **Your library stays with you.** It runs in one container and keeps your library in one folder. There is no Kothai cloud account.
- **AI is optional.** Use a hosted service or your own Ollama, or leave AI off and use Kothai as a bookmark manager.

[See what it can do](https://getkothai.com/docs/getting-started/what-is-kothai)

## Quick start

With [Docker](https://docs.docker.com/get-started/get-docker/) installed, run:

```bash
curl -fsSL https://getkothai.com/install.sh | sh
```

Or put it on Railway or Render, then open the link in the deploy log to create your account:

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/kothai?referralCode=kothai) [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/IbrahimTareq/kothai)

Next: [connect an AI service](https://getkothai.com/docs/how-it-works/models) · [use it away from home](https://getkothai.com/docs/running-it/remote-access) · [backups](https://getkothai.com/docs/running-it/backups)

## Contributing

Issues and pull requests are welcome. For anything sizeable, open an issue first so we can agree on the shape. AI-assisted pull requests are fine as long as a person has read them. The [development guide](docs/development.md) covers setup.

## License

Released under [AGPL-3.0](LICENSE).