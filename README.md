# Present · Ellenial

Show a PowerPoint, a PDF or pictures on any TV, without a cable, an account or PowerPoint.

1. **Choose your presentation.** It stays on your phone or computer. Nothing is uploaded.
2. **Put it on the screen.** Cable? You're set. No cable: Screen Mirroring on iPhone, iPad and Mac, Cast or Smart View on Android, Windows + K on Windows.
3. **Present.** Tap right for next, left for back, or use the arrow keys or a clicker. Close the tab and it's gone.

Made for the moments when presenting is needlessly hard: a PowerPoint at home with no cable, a file someone just sent you at an off-site, an old conference laptop without PowerPoint.

## How it works

- Plain HTML, CSS and JavaScript, no build step, no backend, no database.
- The file is read in the browser (`File.arrayBuffer()`), drawn by [pdf.js](https://github.com/mozilla/pdf.js) or [@aiden0z/pptx-renderer](https://github.com/aiden0z/pptx-renderer), and dropped when the tab closes. Nothing is sent anywhere, nothing is stored, no analytics.
- The screen follows the device's own sleep and lock settings. (A stay-on screen was tried on 9 Nov 2026 and removed: it worked a little too well.)
- Works offline after the first visit (service worker, readers included).
- English and Swedish (`lang.js`), Auto / Light / Dark (`ellenial-theme.js`), the shared "?" help (`ellenial-help.js`).

## Run it locally

Serve the folder with any static server, for example `python3 -m http.server`, and open it. Test with `?lang=sv|en` and `?theme=light|dark` (not saved).

To run it with the same security headers as the live site (recommended, because the Content-Security-Policy blocks things a plain server lets through): `node dev/server.mjs`, then open http://localhost:4173.

## Find your way around

| File | What it is |
| --- | --- |
| `app.js` | Starts the app. Read its first lines: they say where everything lives. |
| `screens.js` | What you see before and after presenting: Home, Loading, Ready, the header and the footer. Most texts and buttons are here. |
| `presenting.js` | The black full-screen stage: moving between slides, the fading controls, taps, keys and clickers. |
| `open-files.js` | Reading a PDF, pictures or a PowerPoint file. |
| `shared.js` | What the other four need: translation, building page elements, and what the app remembers. |
| `lang.js` | The Swedish texts, keyed by the English ones. |
| `styles.css` | Present's own look. |
| `sw.js` | Offline support. Bump `VERSION` in it whenever any file changes, and add new files to its `FILES` list (the smoke test checks the list). |
| `ellenial-*.js/.css`, `visit-counter.js` | Shared Ellenial files, copied unchanged between the apps. Change them in all apps or none. |
| `vendor/` | Other people's libraries, unmodified. See `vendor/README.md`. |
| `dev/` | Tools for checking changes. Not part of the live site. |

## Check your changes

The app has no build step. The `dev/` folder only holds tools that check your work, and needs Node.js and Google Chrome.

```
npm ci --prefix dev --ignore-scripts    # once: installs exact, pinned versions
npm --prefix dev run check              # formatting + linter + browser smoke test
npm --prefix dev run format             # lets Prettier fix the formatting for you
```

- **Formatting** (Prettier): one consistent layout, so nobody has to think about it. Settings in `.prettierrc.json`.
- **Linter** (ESLint): catches mistakes such as unused variables and duplicate translation keys. Settings in `dev/eslint.config.mjs`.
- **Smoke test** (`dev/smoke.test.mjs`): opens the real app in Chrome and does what a person does: opens a PDF, pictures and a PowerPoint file, moves between slides with keys and taps, ends, drops a file on the page. If it passes, the app still behaves the same.

GitHub runs the same check on every pull request (`.github/workflows/check.yml`).

## Licence

Code: AGPL-3.0 (see `LICENSE`). The Ellenial name and logo: see `TRADEMARK.md`. Vendored libraries: see `vendor/README.md`.

Drawn and designed by Ellen Nilsson, coded with the help of AI.
