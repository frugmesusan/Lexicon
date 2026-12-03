# Feed Reader

A private RSS reader that runs as a web app from this repo. No server and no subscription. Feeds, read state, and saved links stay in your browser on your device.

## Install on the iPhone

1. Open `https://frugmesusan.github.io/Lexicon/rss-reader/` in Safari.
2. Tap Share, then Add to Home Screen.
3. Use only the Home Screen icon from then on. It keeps its own storage, separate from Safari.

## First run

1. In the Feeds panel, tap the menu (three dots), then Import subscriptions (OPML).
2. The first refresh loads each feed. If many load at once, the free public proxies may refuse some. Failed feeds show a "!" and retry on the next refresh.

## Reading

- Articles are marked read only when opened in the reader, never from scrolling the list.
- Use the arrows at the top, or Next article at the bottom, to move through the list.
- Tap the article title to open the original page.
- Tap Full text to load the whole article. Choose the engine under More, then Full-text engine: Readability, Defuddle, or Jina Reader. Jina sends the article address to Jina's servers.
- Tap Text to change size, line spacing, font, and theme.

## Add feeds

Tap the plus button. Enter a feed address or any website address. The app looks for the feed and lets you choose a folder.

## Read later

- Tap Later on any article.
- To save a link from another app: copy it, then in the Feeds menu choose Save a link for later and paste it.

## Sync between devices

1. Feeds menu, then Export sync file. In the Share sheet choose Save to Files and pick an iCloud Drive folder.
2. On the other device, Feeds menu, then Import sync file, and select that file.

Import merges. The newest change to each article's read or starred state wins. Settings are included. Article text is not.

## Optional: your own proxy

The app falls back to free public proxies (allorigins.win, codetabs.com), which can be slow or rate limited. For reliability, deploy `feedreader-proxy-worker.js` as a free Cloudflare Worker:

1. Create a Cloudflare Worker and paste in the file.
2. Set `ALLOWED_ORIGINS` to `https://frugmesusan.github.io`.
3. In the app, open Settings, then Proxies, and add `https://YOUR-WORKER.workers.dev/?url={url}`.

## File names

Every file in this folder starts with `feedreader` (except `index.html`), and the offline cache is named `feed-reader-<build>`, so nothing collides with Lexicon or carbs.
