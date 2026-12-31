# Connect your phone

## 1. Get the app

The app isn't in any app store yet, so for now you have to build it yourself. The steps are in the app's README, for [Android](../apps/mobile/README.md#on-an-android-phone) and for the [iPhone Simulator](../apps/mobile/README.md#on-an-iphone). It doesn't cover installing on a real iPhone.

## 2. Scan the code

1. On your computer, open Kothai and go to **Settings → Phone & keys**.
2. Next to **Connect a phone**, click **Show code**. If Kothai asks for an address, [type one in](#which-address-to-use).
3. In the app, tap **Scan QR code** and point your phone at the screen.

The code works once, for five minutes. Click **New code** if it runs out.

**Only have your phone?** Open Kothai in its browser and go to **Settings → Phone & keys**. Tap **Connect…**, then **Open in the Kothai app**, then **Connect**.

**Can't scan?** Tap **Type it in instead** and enter Kothai's address, your email and your password. If the address has no https, type `http://` in front.

## Which address to use

| Where Kothai runs | Address |
|---|---|
| Railway or Render | The address you open it at |
| Your computer | `http://<computer-name>.local:5173`, or its [IP address](remote-access.md#at-home), like `http://192.168.1.20:5173`. Works on your home network only |
| Your own server | Its https address |

An iPhone needs https everywhere except on your home network.

## Change the address

1. On your computer, click **Show code** and type the new address in the box.
2. Scan the code with your phone's own camera, not the app.
3. Tap **Open in Kothai**, then **Switch**.

If some saves were still waiting to send, open **Settings** in the app, tap the line for the old address, then **Send here**.

If the old address was unreachable when you switched, [remove the old key](#remove-a-phone) yourself.

## Remove a phone

In **Settings → Phone & keys**, find the phone, click **Remove**, then **Remove key**. Do this if you lose it. You can also use **Settings → Disconnect** in the app.

## If it doesn't connect

- At home, put the phone on the same Wi-Fi as the computer and turn off any VPN. If a `.local` address fails, use the IP address.
- If an iPhone asks to find devices on your local network, allow it.
- Away from home, Kothai needs a [public https address](remote-access.md#away-from-home).
