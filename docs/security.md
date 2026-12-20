# Security

Kothai is a **single-account, self-hosted** app. Every device signs in once.

## Signing in

An email and a password. The password is hashed with scrypt. A browser's session is a random token kept in an HttpOnly, SameSite=Lax cookie (Secure over https) and lasts a year from its last use. Only a SHA-256 hash of each token is stored, so a copy of `data/` signs nobody in.

Signing in is throttled: ten failures in 15 minutes per address, and per account. The cost of the second is that someone who knows your email can make your own sign-in wait that long; a restart forgives everyone. A wrong email and a wrong password get the same answer, in about the same time.

Every request that changes data must be sent as `application/json` (a restore as `application/octet-stream`). SameSite ignores the port, so without this a page on another port of `localhost` could post with your cookie; neither type can be sent by a form or without the browser asking first.

A forgotten password is reset with a one-time link from `kothai reset-password` or `KOTHAI_RESET_PASSWORD=1` ([auth](api-auth.md#forgotten-password)). It signs every browser out.

## Keys

A key lets a script or a Shortcut reach Kothai without signing in. A `save` key opens `POST /api/v1/items` and nothing else, so a leaked one costs you junk links, not your library. A `full` key is everything a browser can do. Only hashes are stored, and Settings lists each key with its last use and removes it.

## The SSRF guard

Every URL Kothai fetches for a link preview is attacker-influenced. The SSRF guard resolves the hostname and blocks private/loopback ranges.

`KOTHAI_ALLOW_PRIVATE_FETCH=1` disables the check for previewing intranet links on a trusted network.

## Secrets handling

A backup holds the library, never the way in: no email, password hash, session or key.

An inference endpoint and key entered in the app go to `data/credentials.json`, never into the database. The file is plain text, so treat a backup of `data/` as holding your key.

## Deployment guidance

| Where it runs | What to do |
|---|---|
| **Localhost / LAN** | Nothing more than signing in. |
| **Tailscale** | Recommended. Nothing exposed publicly. |
| **Public hostname** | Put TLS in front. |

> [!CAUTION]
> Until an account exists, the link Kothai prints in its log creates it. Create the account before Kothai is reachable by anyone else.
