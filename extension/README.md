# Browser extension

One click, or Alt+Shift+S, saves the page you are on to the Design Extractor on this computer. A small card on the page shows how the capture goes. For Chrome, Edge and other browsers built on Chromium.

## Install

It is not in a store yet:

1. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder.
3. Pin it to the toolbar.

It needs a Design Extractor newer than 0.1.0. An older one refuses it, and the card then says to update.

## How it works

- Only the page's address is sent, and only to this computer. The app visits the page itself, so a page behind a login is captured as a visitor sees it.
- It looks for the app on ports 47390 to 47409, then 3000 (a server run from the source).
- While the app is closed, pages are kept in the browser and sent within about 30 seconds of both being open.
- It can read a page only when you click its button there.
- The API lets this extension hand over pages and listen, nothing else ([guard.ts](../src/infra/http/guard.ts)). It is known by its id, which comes from `key` in the manifest. A store gives it another id, to be added there.

There is no build step. `address.js` has to write addresses the way the library does; `bun test extension` checks it.
