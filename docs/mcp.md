# Connect an assistant

Let Claude search and read your library. It finds what you saved by meaning, quotes the passage, and links back to it in Kothai. It cannot add, change or delete anything.

Kothai speaks MCP, the protocol Claude uses for connectors, at `/mcp` on your Kothai instance's own address. Other assistants that speak MCP over HTTP can use it too.

## 1. Make a key

1. Open Kothai and go to **Settings → Phone & keys**.
2. Next to **Connect an assistant**, click **Connect…**.
3. Keep the name **Claude**, or type your own, and click **Make key**.

Kothai shows a command and an address. Copy what you need now: they are shown only once. If you lose them, remove the key and make another.

## 2. Claude Code

Run the command Kothai showed you. It looks like this:

```bash
claude mcp add --transport http kothai https://kothai.example.com/mcp --header "Authorization: Bearer <your key>"
```

Claude Code runs on your own computer, so any address that computer can open works, `http://localhost:5173` included.

## 3. Claude on the web and phone

1. On [claude.ai](https://claude.ai), open **Settings → Connectors** and add a custom connector.
2. Paste the secret address Kothai showed you, `https://<your Kothai instance>/mcp/<your key>`.
3. The connector is then on your phone too, in the Claude app.

> [!WARNING]
> The key is in the secret address itself. Anyone with this address can read your library until you remove it. Do not paste it anywhere but Claude.

Claude on the web and phone reaches your Kothai instance from Anthropic's cloud, not from your own network. It needs a public `https` address. `localhost`, a home address like `192.168.1.5`, and a Tailscale address like `100.101.1.1` all fail, and Kothai says so under the address when you are on one of those.

A Tailscale name, `https://kothai.<your-tailnet>.ts.net`, shows no warning, because Kothai cannot tell from the name whether it is open to the internet. It works for Claude on the web and phone only with Tailscale Funnel. With Tailscale Serve alone, which is the usual setup, only your own devices reach it, and Claude on the web and phone cannot.

To get a public address, see [Reaching Kothai](remote-access.md). Tailscale Funnel works, and so does a Cloudflare Tunnel, unless Cloudflare Access is in front of it: Access stops Claude as it stops everyone else.

## Removing it

Go to **Settings → Phone & keys**, find the key under the name you gave it, marked **Assistant**, and click **Remove**. Claude loses access at once, and the secret address stops working.
