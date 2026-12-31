# Security

Kothai has one account, and every device signs in to it.

> [!CAUTION]
> Until you create the account, anyone who can read Kothai's log can create it. Do it before others can reach Kothai.

## Where you run it

| Where | What to do |
|---|---|
| Your computer or home network | Sign in. Nothing else is needed |
| A public address | Always use https |

## Signing in

Your password is stored only as a scrypt hash, and sign-ins and keys as SHA-256 hashes. A browser stays signed in for a year after you last use it.

Ten wrong passwords in 15 minutes lock sign-in for a while, for that address and for the account. Someone who knows your email could use this to lock you out for up to 15 minutes. Restarting Kothai clears it.

To reset a password, you need access to the computer or service that runs Kothai. A reset signs out every browser. Keys keep working.

## Keys

You make and remove keys in **Settings → Phone & keys**. They never expire.

| Key | What it can do |
|---|---|
| `save` | Save links. It can't read anything |
| `mcp` | Search and read your library, for an assistant like Claude |
| `full` | Everything you can do in a browser. A connected phone gets one of these |

The code that connects a phone works once, for five minutes. Whoever scans it gets a `full` key, so only show it to your own phone.

## Links you save

Kothai fetches every page you save. It refuses addresses on your private network, so a link can't be used to reach your router or other devices. `KOTHAI_ALLOW_PRIVATE_FETCH=1` turns that check off.

Instagram and TikTok posts are read by [yt-dlp](https://github.com/yt-dlp/yt-dlp), which makes its own requests outside that check. Kothai runs it only on links to posts on those two sites. [ffmpeg](https://ffmpeg.org) reads the videos and can open only local files in the formats Kothai allows, never the network.

## Your AI key

A key you enter in the app is stored as plain text in `data/credentials.json`. Kothai's own backups leave it out, but a copy of the whole `data` folder includes it. Kothai sends the key only to the service it belongs to.
