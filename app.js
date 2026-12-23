/*! Present · an Ellenial app · AGPL-3.0 · https://github.com/phoenixcyberpunk/ellenial-present
 *
 * Open a PowerPoint, PDF or pictures in the browser and show them full screen, so a cable or the
 * phone's own screen mirroring can put them on a TV. The file never leaves this device: it is read
 * here, drawn here, and dropped when the tab closes. No server, no account, nothing saved.
 *
 * The screen follows the device's own sleep and lock settings (Ellen, 9 Nov 2026: the stay-on
 * screen was removed; it worked a little too well).
 *
 * Libraries (served from this site, loaded only when needed): pdf.js (Apache-2.0) for PDFs and
 * @aiden0z/pptx-renderer (Apache-2.0) for PowerPoint files. See vendor/README.md.
 *
 * WHERE THINGS LIVE
 *   app.js          this file: starts the app. Start reading here.
 *   screens.js      what you see before and after presenting: Home, Loading, Ready, header, footer
 *   presenting.js   the black full-screen stage: slides, controls, taps, keys and clickers
 *   open-files.js   reading a PDF, pictures or a PowerPoint file
 *   shared.js       what all of them need: translation, building page elements, the app's state
 *
 * WHO USES WHOM (arrows point at what a file imports; nothing points back up)
 *   app.js  →  screens.js  →  presenting.js  →  shared.js
 *                          →  open-files.js  →  shared.js
 *
 * WHEN YOU ADD OR RENAME A FILE: add it to FILES in sw.js and bump VERSION there, or phones that
 * use Present offline keep the old set.
 */
import { state } from './shared.js';
import { listenForDroppedFiles, openFiles, renderHome } from './screens.js';
import { listenForPresentingInput } from './presenting.js';

listenForPresentingInput();
listenForDroppedFiles();
renderHome();

// Offline after the first visit (the libraries are cached too, so it works on a venue with bad
// Wi-Fi). When you change any file, bump VERSION in sw.js so phones pick up the new one.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// For the browser tests only (dev/smoke.test.mjs). The page itself never uses this.
window.__present = {
  get doc() {
    return state.openPresentation;
  },
  get view() {
    return state.currentView;
  },
  get current() {
    return state.currentSlideIndex;
  },
  openFiles,
};
