# Zamen AI

Arabic RTL editorial news PWA. Static HTML/CSS/JavaScript; no application server required.

## Local development

From the repository root run `python3 -m http.server 4173` and open http://localhost:4173/. Use a fresh browser profile for service-worker tests.

## Architecture

- `index.html`, `styles.css`, `app.js`: navigation, editorial feed, reader, bookmarks and theme.
- `sw.js`: offline shell and last usable data cache.
- `data/news.json`, `data/sheets-news.json`: feeds with `items` arrays.
- `data/images.json`, `data/licensed-articles.json`, `data/rss-classifications.json`: lookup maps.

## Verification

Run `node --check app.js`, `node --check sw.js`, and `node --test tests/reliability.test.cjs`. Browser regression checks must cover iPad/mobile/desktop, both themes, reader, search, bookmarks and offline recovery.

## Engineering policy

See AGENTS.md. Do not merge or deploy without authorization. Roll back a change by reverting its commits; keep asset and service-worker cache versions synchronized.
