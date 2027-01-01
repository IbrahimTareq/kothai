# Security

Kothai has one owner, who creates the first account and can invite other people. Everyone signs in with their own email and password.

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

To change your password, go to **Settings → Password**. You need the current one. It signs out your other browsers.

To reset a password, you need access to the computer or service that runs Kothai. A reset signs out every browser. Keys keep working.

## People you invite

Everyone you invite shares your one library. Only invite people you trust with all of it.

| | You, the owner | Someone you invited |
|---|---|---|
| See, add, edit and delete saves and spaces | Yes | Yes |
| Ask, with their own private chats | Yes | Yes |
| Change their own password, and make their own keys | Yes | Yes |
| Empty the trash | Yes | No |
| AI settings and usage | Yes | No |
| Backups, restore, export and erasing everything | Yes | No |
| Invite and remove people | Yes | No |

What someone deletes waits in the trash for 30 days, so you can put it back.

An invitation link works once, for seven days. Whoever opens it first joins, so send it privately. You can cancel one that has not been used.

Chats are private inside Kothai, but a backup you download holds everyone's.

## Keys

You make and remove your own keys in **Settings → Phone & keys**. They never expire.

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
