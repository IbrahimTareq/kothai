# Connect your phone

Get the Kothai app onto your phone, then scan a code from your computer.

## 1. Get the app

The app is not in any app store and there is nothing to download. You build it yourself from [Kothai's source](https://github.com/IbrahimTareq/kothai).

- **Android:** follow [On an Android phone](../apps/mobile/README.md#on-an-android-phone). You need a computer with the developer tools listed there, and a USB cable.
- **iPhone:** [On an iPhone](../apps/mobile/README.md#on-an-iphone) builds the app on a Mac and runs it in the iPhone Simulator. It does not cover putting it on your own iPhone.

## 2. Scan the code

1. On your computer, open Kothai and go to **Settings → Phone & keys**.
2. Next to **Connect a phone**, click **Show code**.
3. On your phone, open the Kothai app, tap **Scan QR code** and point it at the screen.

That's it. The code works once, for five minutes. If it expires, click **New code**.

The box above the code holds the address your phone will use. If it says your phone can't open that address, type one it can: see [Which address to use](#which-address-to-use).

**Using your phone's own camera instead:** scan the code, tap **Open in Kothai** on the page that opens, then **Connect** in the app.

**No camera:** tap **Type it in instead** and enter your Kothai's address, email and password. If the address has no https, type `http://` in front.

## Which address to use

An iPhone accepts plain `http` for an IP address (such as `192.168.1.20`) or a name ending in `.local`. For anything else, use `https`. Android works with either.

### Railway

Open Kothai at its Railway address before you click **Show code**. The box already holds the right address.

### Home Wi-Fi

If you opened Kothai as `localhost`, type the computer's network address in the box instead, for example `http://192.168.1.20:5173`. This works only while your phone is on the same Wi-Fi.

If an iPhone asks to let Kothai find devices on your local network, allow it.

### Tailscale

This works away from home too. Install Tailscale on your phone and [on the computer running Kothai](remote-access.md), signed in to the same account.

For an `https` address:

1. In the Tailscale admin console, under **DNS**, turn on **HTTPS Certificates**.
2. On the computer running Kothai, run:

```bash
tailscale serve --bg 5173
```

3. Type the `https://<machine>.<your-tailnet>.ts.net` address into the box above the code.

If you use the [Tailscale sidecar](remote-access.md), you already have that address: skip to step 3.

## Change the address

To move a connected phone to a new address, for example from Wi-Fi to Tailscale:

1. On your computer, click **Show code** and type the new address in the box.
2. Scan the code with your phone's **own camera**.
3. Tap **Open in Kothai**, then **Switch**.

The old key is removed for you. If the old address could no longer be reached, it stays in the list, and you can [remove it](#remove-a-phone).

If something you saved is still waiting to be sent, open **Settings** in the app. Tap the line that says it was saved for the old address to send it to the new one.

## Remove a phone

Each connected phone has its own key, named after the kind of phone and the date. Go to **Settings → Phone & keys**, click **Remove** next to it, then **Remove key**. Do this if you lose a phone.

In the app, **Settings → Disconnect** does the same, as long as the phone can reach your server.

## If it doesn't connect

- **The app can't reach your Kothai:** put the phone on the same Wi-Fi as the computer, or turn Tailscale on.
- **The code has expired:** make a new one. Making a new code also ends the one before it.
