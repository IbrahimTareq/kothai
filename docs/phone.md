# Connect your phone

Get the Kothai app onto your phone, then scan a code from your computer, or tap once if you only have the phone.

## 1. Get the app

The app is not in any app store and has no download. You build it from [Kothai's source](https://github.com/IbrahimTareq/kothai).

- **Android:** follow [On an Android phone](../apps/mobile/README.md#on-an-android-phone). It needs a computer with developer tools, and a USB cable.
- **iPhone:** [On an iPhone](../apps/mobile/README.md#on-an-iphone) builds the app on a Mac and runs it in the iPhone Simulator. It does not cover putting it on your own iPhone.

## 2. Scan the code

1. On your computer, open Kothai and go to **Settings → Phone & keys**. No **Connect a phone** there? [Update Kothai](backups.md#upgrading).
2. Next to **Connect a phone**, click **Show code**.
3. No code? Kothai is open at `localhost` and does not know this computer's name on your network. Type its [network address](#home-wi-fi) in the box.
4. On your phone, open the Kothai app, tap **Scan QR code** and point it at the screen.

The code works once, for five minutes. If it expires, click **New code**.

**No computer?** Open Kothai in your phone's browser and sign in. In **Settings → Phone & keys**, tap **Connect…**, then **Open in the Kothai app**, then **Connect** in the app.

**Using your phone's own camera instead:** scan the code, tap **Open in Kothai** on the page that opens, then **Connect** in the app.

**No camera:** tap **Type it in instead** and enter your Kothai instance's address, email and password. If the address has no https, type `http://` in front.

## Which address to use

On an iPhone, use plain `http` only on your home network, and `https` for anything else, including Tailscale. Android works with either.

### Railway

Setting Kothai up for the first time? The last step, **Put it on your phone**, shows the code.

Later, open Kothai at its Railway address before you click **Show code**. The box already holds the right address.

### Home Wi-Fi

Installed with the script on a Mac, or on Linux with Avahi? The code already holds your computer's name, like `http://annas-macbook.local:5173`, and the last step of the setup shows it. The name keeps working when your router gives the computer a new number.

If the phone can't reach the name, turn off any VPN on the phone first. Android 11 and older may not know such names. If it still can't, or there is no name, use the number instead.

Find the address of the computer that runs Kothai (not always the one you're reading on):

- **Mac:** System Settings → Wi-Fi → **Details** beside your network.
- **Windows:** Settings → Network & internet → Wi-Fi → your network, or **Ethernet** on a cable, at **IPv4 address**.
- **Linux:** run `hostname -I` and use your home network's address, usually the one starting `192.168.` or `10.`. Ignore Docker's (often `172.17.`) and Tailscale's (`100.`).

Type it in the box like this: `http://192.168.1.20:5173`. Use your own port if you installed Kothai on another. Your phone must be on the same home network. If an iPhone asks to let Kothai find devices on your local network, allow it.

### Tailscale

This works away from home too. Install Tailscale on your phone, signed in to your account.

**Running the Tailscale sidecar** (Tailscale in a Docker container beside Kothai, from [Reaching Kothai](remote-access.md))? Type its `https://kothai.<your-tailnet>.ts.net` address in the box. You're done.

Otherwise, install Tailscale on [the computer running Kothai](remote-access.md) too. For an `https` address:

1. In the Tailscale admin console, under **DNS**, turn on **HTTPS Certificates**.
2. On that computer, run this, with your port if it isn't 5173. On Linux you may need `sudo` in front.

```bash
tailscale serve --bg 5173
```

3. Type the `https://<machine>.<your-tailnet>.ts.net` address in the box.

## Change the address

For example, from Wi-Fi to Tailscale:

1. On your computer, click **Show code** and type the new address in the box.
2. Scan the code with your phone's **own camera**.
3. Tap **Open in Kothai**, then **Switch**.

The old key is removed for you. If the old address was unreachable, [remove the old key yourself](#remove-a-phone).

Saves still waiting? In the app's **Settings**, tap the line saved for the old address, then **Send here**.

## Remove a phone

Lost a phone? In **Settings → Phone & keys**, find its key (named by phone type and date), click **Remove**, then **Remove key**.

**Settings → Disconnect** in the app does the same if it can reach your server.

## If it doesn't connect

If the app can't reach your Kothai instance, put the phone on the same home network as the computer, or turn Tailscale on.
