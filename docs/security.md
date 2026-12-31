# Security

Kothai is a **single-account, self-hosted** app. Every device signs in once.

## Creating the account

Until someone creates the account, Kothai shows only the setup page, which needs the setup code. The code is `KOTHAI_SETUP_CODE`, or one made at each start and printed in the log. It is never stored, and does nothing once the account exists. Five wrong codes lock setup for 15 minutes, for everyone: a stranger can keep an unclaimed public install locked, and a restart clears it.

An install that set `KOTHAI_PASSWORD` before 2.0 uses that password in place of the code, and it stays the password.

## Signing in

An email and a password. The password is hashed with scrypt. A browser's session is a random token kept in an HttpOnly, SameSite=Lax cookie (Secure over https) and lasts a year from its last use. Only a SHA-256 hash of each token is stored, so a copy of `data/` signs nobody in.

Signing in is throttled: ten failures in 15 minutes per address, and per account. Behind a proxy, the address is the one the proxy reports for the visitor. The cost of the second is that someone who knows your email can make your own sign-in wait that long; a restart forgives everyone. A wrong email and a wrong password get the same answer, in about the same time.

Every request that changes data must be sent as `application/json` (a restore as `application/octet-stream`). SameSite ignores the port, so without this a page on another port of `localhost` could post with your cookie; neither type can be sent by a form or without the browser asking first.

A forgotten password is reset with a one-time link from `kothai reset-password` or `KOTHAI_RESET_PASSWORD=1` ([auth](api-auth.md#forgotten-password)). It signs every browser out. On an install with no account it opens nothing.

## Keys

A key lets a script or a Shortcut reach Kothai without signing in. A `save` key opens `POST /api/v1/items` and nothing else, so a leaked one costs you junk links, not your library. A `full` key is everything a browser can do. Only hashes are stored, and Settings lists each key with its last use and removes it.

## Connecting a phone

The code a phone is connected with is random, as long as a key. It works once, for five minutes, and a new one ends the one before it. It is held in memory only, hashed: never written to the database, a backup or the log, and gone at a restart. Whoever uses it gets a `full` key, so show it only to your own phone. The key is listed, and removed, in Settings like any other.

## The SSRF guard

Every URL Kothai fetches for a link preview is attacker-influenced. The SSRF guard resolves the hostname and blocks private/loopback ranges.

`KOTHAI_ALLOW_PRIVATE_FETCH=1` disables the check for previewing intranet links on a trusted network.

## yt-dlp

Instagram and TikTok posts are read by [yt-dlp](https://github.com/yt-dlp/yt-dlp), which makes its own requests, outside the SSRF guard. So it runs only for the URL of an Instagram or TikTok post, with only those sites' extractors, no environment but `PATH` and no config files. Reading a post downloads nothing: the pictures it names are fetched by Kothai, through the guard. A post's video is downloaded only to read its frames, at most 100 MB (measured again once written, since a server can announce a smaller size or none at all) and for at most 3 minutes.

Those frames are pulled by [ffmpeg](https://ffmpeg.org), from a file someone else posted. ffmpeg reads a playlist, an HLS or concat file, by opening whatever it names, local files included. So Kothai tells it the format from the file's extension (only `.mp4`, `.mov` and `.webm`), never lets it guess from the contents, and lets it open files only, never the network.

## Secrets handling

A backup holds the library, never the way in: no email, password hash, session or key.

An inference endpoint and key entered in the app go to `data/credentials.json`, never into the database. The file is plain text, so treat a backup of `data/` as holding your key. A key goes only to the service it belongs to: one Kothai doesn't recognise is sent nowhere until you say whose it is.

## Deployment guidance

| Where it runs | What to do |
|---|---|
| **Localhost / LAN** | Nothing more than signing in. |
| **Tailscale** | Recommended. Nothing exposed publicly. |
| **Public hostname** | Put TLS in front. |

> [!CAUTION]
> Until an account exists, anyone who can read Kothai's log can create it. Create the account before others can reach Kothai.
