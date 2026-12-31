# Open Kothai on other devices

## At home

Any device on the same network can open Kothai. Use the computer's name or its IP address, with the port:

- `http://<computer-name>.local:5173`
- `http://192.168.1.20:5173`

To find the IP address:

- **Mac:** System Settings → Wi-Fi → **Details** beside your network.
- **Windows:** Settings → Network & internet → Wi-Fi → your network, at **IPv4 address**.
- **Linux:** run `hostname -I` and use the one that starts with `192.168.` or `10.`.

`localhost` works only on the computer that runs Kothai.

## Away from home

Run Kothai on [Railway](self-hosting.md#on-railway) or [Render](self-hosting.md#on-render). Either gives you a public https address that works on any device, and with Claude on the web.

Already have a library at home? [Download a backup](backups.md#download-a-backup), then restore it in your new Kothai.

If you have your own server and domain, you can use those instead. Create your Kothai account first, and always use https.
