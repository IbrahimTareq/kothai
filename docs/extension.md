# Save from your browser

The Kothai extension saves the page you are on, in one click. It works in Chrome, Brave and other browsers built on Chrome, on a computer.

## 1. Install it

The extension isn't in the Chrome Web Store yet, so for now you build it yourself. You need [Node 24 and pnpm](development.md#setup).

```bash
pnpm install && pnpm build:extension
```

1. Open `chrome://extensions` (in Brave, `brave://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `apps/extension/dist` folder.
3. Click the puzzle piece in the toolbar and pin **Kothai**.

Keep the folder: the browser runs the extension from it. After an update, build again and click the reload arrow on the extension's card.

## 2. Connect it

1. Sign in to Kothai in the same browser.
2. Click the Kothai icon on any page and enter your Kothai's address, like `http://localhost:5173`.
3. Click **Connect**, then allow it when your browser asks.

Your browser asks about that one address only. A home address works without https.

## 3. Save a page

Click the icon, or press **Alt+Shift+K** (**Option+Shift+K** on a Mac). It saves straight away. To say why you kept the page, type a note and press Enter.

Change the shortcut at `chrome://extensions/shortcuts`.

Kothai gets the page's address and your note, then reads the page itself. A page only you can see, such as one behind a sign-in, is saved as a link without its text.

## What it can do

It gets a key that can [only save](security.md#keys). It can't read, change or delete anything in your library. It sees a page only when you click the icon or press the shortcut, and sends its address to your Kothai and nowhere else.

## Disconnect

1. Right-click the icon, choose **Options**, then click **Disconnect**.
2. In Kothai, go to **Settings → Phone & keys**, find the key, named like "Chrome on macOS · 31 Dec 2026", and click **Remove**.

If you lose the computer, the second step is enough.

## If it doesn't work

- **Can't reach your address:** check that Kothai opens at that address in the same browser.
- **No longer connected:** its key was removed, or its access was turned off in the browser. Click **Continue** to connect again.
- **Only web pages can be saved:** the browser's own pages, and files on your computer, can't be.
