# Connect an assistant

Let Claude search and read your library. It can't add, change or delete anything. Other assistants that support MCP over HTTP work too.

## 1. Make a key

1. In Kothai, go to **Settings → Phone & keys**.
2. Next to **Connect an assistant**, click **Connect…**, then **Make key**.
3. Copy the command or the address. Kothai shows them only once.

## 2. Add it to Claude

**Claude Code:** run the command you copied.

**Claude on the web and phone:** on [claude.ai](https://claude.ai), go to **Settings → Connectors**, add a custom connector and paste the address. It then works in the phone app too.

> [!WARNING]
> The address contains your key. Anyone who has it can read your library, so paste it only into Claude.

Claude on the web and phone needs a [public https address](remote-access.md#away-from-home), such as the one Railway gives you. `localhost` and home network addresses don't work. Claude Code works with any address your computer can open.

## Remove it

In **Settings → Phone & keys**, find the key marked **Assistant** and click **Remove**. Claude loses access at once.
