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
 * HOW THIS FILE IS LAID OUT (top to bottom)
 *   1. Settings and state     the numbers you might want to change, and what the app remembers
 *   2. Small helpers          building page elements, icons
 *   3. Opening files          working out the kind of file, then one "reader" per kind
 *   4. Shared page parts      header, settings button, help, footer
 *   5. Screens                Home, Loading, Ready
 *   6. Presenting             start, stop, moving between slides, the fading controls
 *   7. Input                  taps and swipes, keyboard and clickers, drag and drop
 *   8. Start                  shows the Home screen and turns on offline support
 *
 * HOW THE SCREENS FOLLOW EACH OTHER
 *   home  → (a file is chosen) →  loading  →  ready  → (Start presenting) →  present
 *   present → (End or Esc) → ready          ready → (Back or Choose another) → home
 *   If the file can't be opened: loading → home, with a message.
 */

/* =====================================================================================
   1. Settings and state
   ===================================================================================== */

/** Translates an English text to the chosen language. Comes from lang.js. */
const tx = window.tx || ((englishText) => englishText);

const PDFJS_URL = '/vendor/pdfjs/pdf.min.mjs';
const PDFJS_WORKER_URL = '/vendor/pdfjs/pdf.worker.min.mjs';
const PPTX_RENDERER_URL = '/vendor/pptx-renderer/aiden0z-pptx-renderer.browser.es.js';

const MAX_TOTAL_FILE_BYTES = 400 * 1024 * 1024; // 400 MB for everything chosen at once
const CONTROLS_VISIBLE_MS = 2000; // the footer hint says "2 seconds": change both together
const DEFAULT_SLIDE_ASPECT = 16 / 9;

// PDF pages are drawn at the screen's pixel density so text is sharp, but never above this:
// a denser canvas uses a lot of memory and nobody can see the difference on a TV.
const MAX_PDF_PIXEL_DENSITY = 2.5;
const MAX_CACHED_PDF_PAGES = 8;
const FALLBACK_PREVIEW_WIDTH = 480;
const FALLBACK_PREVIEW_HEIGHT = 270;

// What counts as a tap or a swipe on the slide (in screen pixels and milliseconds).
const SWIPE_MIN_DISTANCE = 50;
const TAP_MAX_MOVEMENT = 12;
const TAP_MAX_DURATION_MS = 600;

// How long to wait after the window changes size before the slide is fitted again.
const REFIT_DELAY_AFTER_FULLSCREEN_MS = 60;
const REFIT_DELAY_AFTER_RESIZE_MS = 120;

const POWERPOINT_EXTENSIONS = ['pptx', 'ppsx', 'pptm', 'ppsm', 'potx', 'potm'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic'];
const FILE_PICKER_ACCEPT = '.pptx,.ppsx,.pptm,.potx,.pdf,application/pdf,image/*,.ppt,.key,.odp';

// Clickers send PageDown / PageUp (some send arrows, "." or "b" for black).
const NEXT_KEYS = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N'];
const BACK_KEYS = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P'];
const FULL_SCREEN_KEYS = ['f', 'F', 'F5'];
const BLACK_SCREEN_KEYS = ['b', 'B', '.'];

const app = document.getElementById('app'); // the normal pages: Home, Loading, Ready
const stage = document.getElementById('stage'); // the black full-screen area for presenting

/**
 * An open presentation. Each reader (openPdf, openImages, openPptx) returns one of these, so the
 * rest of the app never needs to know which kind of file it is showing.
 *
 * @typedef {object} OpenPresentation
 * @property {'pdf' | 'images' | 'pptx'} kind
 * @property {string} name               What the Ready screen shows as the title.
 * @property {number} count              How many slides there are.
 * @property {(box: HTMLElement) => Promise<void>} preview   Draws the first slide into `box`.
 * @property {(slideIndex: number) => Promise<void>} show    Draws a slide on the stage (0 = first).
 * @property {() => void} destroy        Frees the memory the file used.
 * @property {() => void} [fit]          PowerPoint only: fits the slide to the stage again.
 */

/** @type {OpenPresentation | null} */
let openPresentation = null;

/** Which screen is showing. @type {'home' | 'loading' | 'ready' | 'present'} */
let currentView = 'home';

let currentSlideIndex = 0; // 0 = the first slide
let isScreenBlack = false; // the "B" key: a black screen over the slide
let lastErrorMessage = ''; // shown on the Home screen after a file could not be opened

// These exist only while presenting.
let presentingControls = null; // { element, counter }: the buttons on top of the slide
let blackCover = null; // the element that hides the slide while the screen is black
let hideControlsTimer = 0;

/* =====================================================================================
   2. Small helpers
   ===================================================================================== */

/**
 * Builds a page element. Short name because it is used everywhere: h('p', { class: 'x' }, 'Hi').
 *
 * Attributes with special meaning:
 *   class         the CSS class(es)
 *   text          plain text content. Always use this for anything a person or a file supplied.
 *   html          raw HTML. ONLY for our own fixed strings (the icons): never for file content.
 *   onclick etc.  a function becomes an event listener
 * A value of null or false leaves the attribute out; true sets it with no value.
 * Children can be elements, strings, arrays of those, or null/false (skipped).
 */
function h(tagName, attributes, ...children) {
  const element = document.createElement(tagName);

  for (const [name, value] of Object.entries(attributes || {})) {
    if (value == null || value === false) continue;

    const isEventListener = name.startsWith('on') && typeof value === 'function';
    if (name === 'class') element.className = value;
    else if (name === 'text') element.textContent = value;
    else if (name === 'html') element.innerHTML = value;
    else if (isEventListener) element.addEventListener(name.slice(2), value);
    else element.setAttribute(name, value === true ? '' : value);
  }

  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    element.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return element;
}

/** Keeps a number between a lowest and a highest value. */
function clamp(value, lowest, highest) {
  return Math.max(lowest, Math.min(value, highest));
}

/** Keeps a slide number inside the open presentation: never before the first or after the last. */
function clampToSlides(slideIndex) {
  return clamp(slideIndex, 0, openPresentation.count - 1);
}

/** Runs something that is nice to have but allowed to fail (older browsers, blocked features). */
function tryQuietly(action) {
  try {
    action();
  } catch {
    /* fine without */
  }
}

// The drawings inside each icon, as SVG. These are our own fixed strings, so innerHTML is safe.
const ICON_SHAPES = {
  upload: '<path d="M12 15V4M7 9l5-5 5 5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
};

function icon(name, size = 22) {
  const svg =
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON_SHAPES[name]}</svg>`;
  return h('span', { class: 'ic', 'aria-hidden': 'true', html: svg });
}

/* =====================================================================================
   3. Opening files
   ===================================================================================== */

/**
 * Works out what kind of file this is, from its ending and (as a fallback) what the device says.
 * @returns {'pptx' | 'pdf' | 'image' | 'old-ppt' | 'keynote' | 'odp' | 'other'}
 */
function kindOf(file) {
  const fileName = (file.name || '').toLowerCase();
  const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.') + 1) : '';
  const reportedType = file.type || '';

  if (POWERPOINT_EXTENSIONS.includes(extension)) return 'pptx';
  if (extension === 'pdf' || reportedType === 'application/pdf') return 'pdf';
  if (extension === 'ppt' || extension === 'pps') return 'old-ppt';
  if (extension === 'key') return 'keynote';
  if (extension === 'odp') return 'odp';
  if (reportedType.startsWith('image/') || IMAGE_EXTENSIONS.includes(extension)) return 'image';
  return 'other';
}

// What to tell someone who chose a kind of file Present can't open. These are functions, not
// plain texts, so the translation is looked up when the message is shown.
const CANNOT_OPEN_MESSAGES = {
  'old-ppt': () =>
    tx(
      'This is an old PowerPoint file (.ppt). Open it in PowerPoint and save it as .pptx or PDF, and it will work here.',
    ),
  keynote: () =>
    tx(
      'Keynote files can’t be opened in a browser. In Keynote, export it as a PDF (File → Export To → PDF), then choose that here.',
    ),
  odp: () =>
    tx(
      'LibreOffice files can’t be opened here yet. Save it as .pptx or export it as a PDF, then choose that here.',
    ),
  other: () =>
    tx('I can’t open that kind of file. Choose a PowerPoint file (.pptx), a PDF or pictures.'),
};

function picturesLabel(count) {
  return `${count} ${tx('pictures')}`;
}

function slideLabel(slideIndex) {
  return `${tx('Slide')} ${slideIndex + 1}`;
}

/** Goes back to the Home screen and shows why the file could not be opened. */
function showHomeWithError(message) {
  lastErrorMessage = message;
  renderHome();
}

/**
 * The entry point for every way of choosing files: the file picker and drag and drop.
 *
 * One PowerPoint or PDF wins over pictures: if both are chosen, the pictures are ignored.
 * With only pictures, they become the slides.
 */
async function openFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;
  lastErrorMessage = '';

  const pictures = files.filter((file) => kindOf(file) === 'image');
  const documentFile = files.find((file) => kindOf(file) !== 'image');
  const documentKind = documentFile ? kindOf(documentFile) : null;

  const isUnsupportedDocument = documentFile && !['pptx', 'pdf'].includes(documentKind);
  if (isUnsupportedDocument) {
    showHomeWithError(CANNOT_OPEN_MESSAGES[documentKind]());
    return;
  }

  const totalBytes = files.reduce((sum, file) => sum + (file.size || 0), 0);
  if (totalBytes > MAX_TOTAL_FILE_BYTES) {
    showHomeWithError(tx('That file is very large. Try a smaller copy, or save it as a PDF.'));
    return;
  }

  closePresentation();
  const loadingName = documentFile
    ? documentFile.name
    : pictures.length === 1
      ? pictures[0].name
      : picturesLabel(pictures.length);
  renderLoading(loadingName);

  try {
    if (documentKind === 'pdf') openPresentation = await openPdf(documentFile);
    else if (documentKind === 'pptx') openPresentation = await openPptx(documentFile);
    else openPresentation = await openImages(pictures);

    if (!openPresentation.count) throw new Error('empty');
    renderReady();
  } catch (error) {
    console.error(error);
    closePresentation();
    const isPasswordProtectedPdf = error && error.name === 'PasswordException';
    showHomeWithError(
      isPasswordProtectedPdf
        ? tx('That PDF has a password. Open it, save a copy without the password, and try again.')
        : tx(
            'Sorry, I couldn’t open that file. If it’s a PowerPoint file, try saving it as a PDF and open that instead.',
          ),
    );
  }
}

/** Closes the open presentation, frees its memory and empties the stage. */
function closePresentation() {
  if (openPresentation) tryQuietly(() => openPresentation.destroy());
  openPresentation = null;
  stage.innerHTML = '';
}

/**
 * The area on the stage where PDF pages and pictures are drawn. Made the first time it is needed.
 * (PowerPoint files have their own area, made in openPptx.)
 */
function flatSlideArea() {
  let area = stage.querySelector('.flat');
  if (!area) {
    area = h('div', { class: 'flat' });
    stage.prepend(area);
  }
  return area;
}

/* ---------------- reader: PDF ---------------- */

/**
 * PDF: each page is drawn into a canvas the size of the screen, sharp on high-density screens.
 * @returns {Promise<OpenPresentation>}
 */
async function openPdf(file) {
  const pdfjs = await import(PDFJS_URL);
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;

  const fileBytes = new Uint8Array(await file.arrayBuffer());
  // Security: eval and XFA forms are switched off. A PDF is someone else's file, so it gets no
  // way to run code. Keep these two settings.
  const pdf = await pdfjs.getDocument({
    data: fileBytes,
    isEvalSupported: false,
    enableXfa: false,
  }).promise;

  // Drawing a page takes a moment, so drawn pages are kept and reused. The key includes the
  // size, because a page drawn for one window size is blurry or cropped at another.
  const drawnPages = new Map();

  /** Draws one page to fit inside the given width and height. Returns the finished canvas. */
  function drawPage(pageIndex, fitWidth, fitHeight) {
    const cacheKey = `${pageIndex}:${fitWidth}x${fitHeight}`;
    if (drawnPages.has(cacheKey)) return drawnPages.get(cacheKey);

    const drawing = renderPageToCanvas(pageIndex, fitWidth, fitHeight);
    drawnPages.set(cacheKey, drawing);

    // Keep memory in check: when there are too many, forget the one drawn longest ago.
    if (drawnPages.size > MAX_CACHED_PDF_PAGES) {
      const oldestKey = drawnPages.keys().next().value;
      drawnPages.delete(oldestKey);
    }
    return drawing;
  }

  async function renderPageToCanvas(pageIndex, fitWidth, fitHeight) {
    const page = await pdf.getPage(pageIndex + 1); // pdf.js counts pages from 1
    const naturalSize = page.getViewport({ scale: 1 });
    const pixelDensity = Math.min(window.devicePixelRatio || 1, MAX_PDF_PIXEL_DENSITY);
    const scaleToFit = Math.min(fitWidth / naturalSize.width, fitHeight / naturalSize.height);
    const viewport = page.getViewport({ scale: scaleToFit * pixelDensity });

    // The canvas holds more pixels than its size on screen: that is what makes it sharp.
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / pixelDensity)}px`;
    canvas.style.height = `${Math.floor(viewport.height / pixelDensity)}px`;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', slideLabel(pageIndex));

    await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
    return canvas;
  }

  return {
    kind: 'pdf',
    name: file.name,
    count: pdf.numPages,

    async preview(box) {
      const boxSize = box.getBoundingClientRect();
      const firstPage = await drawPage(
        0,
        boxSize.width || FALLBACK_PREVIEW_WIDTH,
        boxSize.height || FALLBACK_PREVIEW_HEIGHT,
      );
      // The preview gets its own copy of the canvas: the cached one may be needed on the stage,
      // and an element can only be in one place on the page.
      const copy = firstPage.cloneNode(false);
      box.replaceChildren(copy);
      copy.getContext('2d').drawImage(firstPage, 0, 0);
    },

    async show(pageIndex) {
      const area = flatSlideArea();
      const width = area.clientWidth;
      const height = area.clientHeight;
      const canvas = await drawPage(pageIndex, width, height);

      // Drawing takes a moment. If the person has already moved on, don't show this page.
      const isStillWanted = currentSlideIndex === pageIndex;
      if (isStillWanted) area.replaceChildren(canvas);

      const hasNextPage = pageIndex + 1 < pdf.numPages;
      if (hasNextPage) drawPage(pageIndex + 1, width, height); // get the next one ready
    },

    destroy() {
      drawnPages.clear();
      pdf.destroy();
    },
  };
}

/* ---------------- reader: pictures ---------------- */

/**
 * Pictures: shown one by one, sorted by file name (how phones and cameras number them).
 * "numeric" sorting puts photo-2 before photo-10.
 * @returns {Promise<OpenPresentation>}
 */
async function openImages(pictures) {
  const sorted = pictures
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  // A "blob:" address lets an <img> show a file straight from the device, with no upload.
  const pictureUrls = sorted.map((file) => URL.createObjectURL(file));

  function pictureElement(index) {
    return h('img', { src: pictureUrls[index], alt: slideLabel(index), draggable: 'false' });
  }

  return {
    kind: 'images',
    name: sorted.length === 1 ? sorted[0].name : picturesLabel(sorted.length),
    count: pictureUrls.length,

    async preview(box) {
      box.replaceChildren(pictureElement(0));
    },

    async show(index) {
      flatSlideArea().replaceChildren(pictureElement(index));
      const nextUrl = pictureUrls[index + 1];
      if (nextUrl) new Image().src = nextUrl; // get the next one ready
    },

    destroy() {
      pictureUrls.forEach((url) => URL.revokeObjectURL(url));
    },
  };
}

/* ---------------- reader: PowerPoint ---------------- */

/**
 * PowerPoint: parsed and drawn here by pptx-renderer. One host element lives in the stage and the
 * renderer fits each slide into it ("contain").
 * @returns {Promise<OpenPresentation>}
 */
async function openPptx(file) {
  const pptxRenderer = await import(PPTX_RENDERER_URL);
  const fileBytes = await file.arrayBuffer();
  // Security: a .pptx is a zip file. The recommended limits stop a "zip bomb" (a tiny file that
  // unpacks to something enormous) from freezing the device. Keep them.
  const unzippedFiles = await pptxRenderer.parseZip(fileBytes, pptxRenderer.RECOMMENDED_ZIP_LIMITS);
  const presentation = pptxRenderer.buildPresentation(unzippedFiles);

  const host = h('div', { class: 'pptx-host' });
  const wrapper = h('div', { class: 'pptx-wrap' }, host);
  stage.replaceChildren(wrapper);

  const hasKnownSize = presentation.width && presentation.height;
  const slideAspect = hasKnownSize
    ? presentation.width / presentation.height
    : DEFAULT_SLIDE_ASPECT;

  // The renderer fits a slide to its container's width, so the container gets the width at which
  // the whole slide fits the screen (letterboxed, like PowerPoint's own slide show).
  function fitToStage() {
    const stageWidth = stage.clientWidth || window.innerWidth;
    const stageHeight = stage.clientHeight || window.innerHeight;
    const widestThatFits = Math.min(stageWidth, stageHeight * slideAspect);
    host.style.width = `${Math.floor(widestThatFits)}px`;
  }

  const viewer = new pptxRenderer.PptxViewer(host, {
    fitMode: 'contain',
    pdfjs: { moduleUrl: PDFJS_URL, workerUrl: PDFJS_WORKER_URL },
  });
  viewer.load(presentation);

  let hasRenderedFirstSlide = false;
  let thumbnail = null;

  function disposeThumbnail() {
    if (thumbnail) tryQuietly(() => thumbnail.dispose());
  }

  return {
    kind: 'pptx',
    name: file.name,
    count: viewer.slideCount,
    fit: fitToStage,

    async preview(box) {
      const boxSize = box.getBoundingClientRect();
      disposeThumbnail();
      // Fit the whole slide in the 16:9 box, so older 4:3 decks aren't cut off at the top.
      const hasBoxSize = boxSize.width && boxSize.height;
      const width = hasBoxSize
        ? Math.min(boxSize.width, boxSize.height * slideAspect)
        : boxSize.width;
      thumbnail = viewer.renderThumbnailToContainer(0, box, {
        width: Math.round(width) || FALLBACK_PREVIEW_WIDTH,
      });
      if (thumbnail && thumbnail.ready) await thumbnail.ready;
    },

    async show(slideIndex) {
      if (!wrapper.isConnected) stage.prepend(wrapper);
      fitToStage();
      // The renderer wants renderSlide for the very first slide and goToSlide after that.
      if (hasRenderedFirstSlide) {
        await viewer.goToSlide(slideIndex);
      } else {
        await viewer.renderSlide(slideIndex);
        hasRenderedFirstSlide = true;
      }
    },

    destroy() {
      disposeThumbnail();
      viewer.destroy();
    },
  };
}

/* =====================================================================================
   4. Shared page parts (the same header, settings, help and footer on every screen)
   ===================================================================================== */

// The three steps, shown both on the Home screen and in the "?" help. A function, not a plain
// list, so the translation is looked up when it is shown.
function howItWorksSteps() {
  return [
    {
      title: tx('Choose your presentation'),
      text: tx(
        'A PowerPoint, a PDF or pictures. It stays on your phone or computer. Nothing is uploaded.',
      ),
    },
    {
      title: tx('Put it on the screen'),
      text: tx(
        'Cable? You’re set. No cable: Screen Mirroring on iPhone, iPad and Mac, Cast or Smart View on Android, Windows + K on Windows.',
      ),
    },
    {
      title: tx('Present'),
      text: tx(
        'Tap right for next, left for back, or use the arrow keys or a clicker. Close the tab and it’s gone.',
      ),
    },
  ];
}

/** The "?" button. Comes from the shared ellenial-help.js; left out if that file didn't load. */
function helpButton() {
  if (!window.EllenialHelp) return null;

  function openHelp() {
    window.EllenialHelp.open({
      title: tx('How it works'),
      lead: tx('Three steps, and your slides are on the big screen.'),
      steps: howItWorksSteps(),
      done: tx('Got it'),
      close: tx('Close'),
      note: tx(
        'Nothing is uploaded and nothing is saved. Your file is opened right here, on this device, and is gone when you close the tab.',
      ),
    });
  }

  return window.EllenialHelp.button({ label: tx('How it works'), onclick: openHelp });
}

/**
 * The shared Ellenial ☰ (ellenial-settings.js): language first, then theme. Changing the language
 * reloads the page (lang.js), so it's only offered on the start page, where no file is open.
 */
function settingsButton() {
  if (!window.EllenialSettings) return null;

  function openSettings() {
    const language = window.EllenialLang;
    const canChangeLanguage = language && currentView === 'home';

    const languageSetting = {
      label: tx('Language'),
      hint: tx('Auto follows your device.'),
      get: () => language.saved || 'auto',
      set: (choice) => {
        if (choice === 'auto') language.clear();
        else language.set(choice);
      },
    };
    const themeSetting = {
      label: tx('Theme'),
      labels: { auto: tx('Auto'), light: tx('Light'), dark: tx('Dark') },
      hint: tx('Auto follows your device.'),
    };

    window.EllenialSettings.open({
      title: tx('Settings'),
      done: tx('Done'),
      close: tx('Close'),
      saved: tx('Saved on this device only.'),
      lang: canChangeLanguage ? languageSetting : null,
      theme: themeSetting,
    });
  }

  return window.EllenialSettings.button({ label: tx('Settings'), onclick: openSettings });
}

function brand() {
  return h(
    'div',
    { class: 'brand' },
    h('img', { src: '/icons/icon-192.png?v=2', alt: '', width: '44', height: '44' }),
    h(
      'div',
      { class: 'brand-words' },
      h('span', { class: 'eyebrow', text: 'Ellenial' }),
      h('h1', { text: tx('Present') }),
    ),
  );
}

/**
 * Two rows, the same in every Ellenial app (Ellen, 8–15 Dec 2026): icon, "Ellenial" and Present
 * on top with a thin line under it; then ☰ settings, Back where there is one, and the "?" at the
 * far right.
 */
function topBar(backButton = null) {
  const pushRestToTheRight = h('span', { class: 'es-push' });
  return h(
    'header',
    { class: 'app-head' },
    h('div', { class: 'es-row1' }, brand()),
    h('div', { class: 'es-row2' }, settingsButton(), backButton, pushRestToTheRight, helpButton()),
  );
}

/** The shared Ellenial footer (9 Nov 2026): Present's own line on top, then the same block as every app. */
function footer() {
  const isSwedish = window.EllenialLang && window.EllenialLang.lang === 'sv';
  const feedbackUrl = `https://ellenial.app/${isSwedish ? 'sv/' : ''}feedback?app=present`;
  const sourceUrl = 'https://github.com/phoenixcyberpunk/ellenial-present';

  return h(
    'footer',
    { class: 'ell-foot' },
    h('div', { class: 'ell-notes' }, h('p', null, tx('Your file is never uploaded or saved.'))),
    h(
      'div',
      { class: 'ell-shared' },
      h(
        'p',
        null,
        h('a', { href: 'https://ellenial.app/drawings', text: tx('Drawn') }),
        ' ',
        tx('and designed by me, coded with the help of AI.'),
      ),
      h(
        'p',
        null,
        tx('Free · no ads · no trackers') + ' · ' + tx('In this app: a simple visit counter'),
      ),
      h(
        'p',
        null,
        h('a', { href: 'https://ellenial.app', text: tx('An Ellenial tool') }),
        ' · ',
        h('a', { href: sourceUrl, text: tx('Source') }),
        ' · ',
        h('a', { href: 'https://ellenial.app/thanks', text: tx('Thanks') }),
        ' · ',
        h('a', { href: feedbackUrl, text: 'Feedback' }),
      ),
    ),
  );
}

/* =====================================================================================
   5. Screens
   ===================================================================================== */

// One hidden <input type="file"> is reused for every "choose a file" button. It is hidden from
// screen readers and the Tab key because the visible buttons do that job.
let filePickerInput = null;

function filePicker() {
  if (filePickerInput) return filePickerInput;

  filePickerInput = h('input', {
    type: 'file',
    class: 'sr-only',
    accept: FILE_PICKER_ACCEPT,
    multiple: true,
    tabindex: '-1',
    'aria-hidden': 'true',
  });
  filePickerInput.addEventListener('change', () => {
    openFiles(filePickerInput.files);
    // Empty the picker, so choosing the same file again still counts as a change.
    filePickerInput.value = '';
  });
  document.body.appendChild(filePickerInput);
  return filePickerInput;
}

function openFilePicker() {
  filePicker().click();
}

// How to get a PDF out of the tools that can't save PowerPoint files Present can read.
function saveAsPdfGuides() {
  return [
    {
      name: 'Google Slides',
      steps: tx(
        'On a computer: File → Download → PDF document. In the phone app: ⋮ → Share & export → Save as → PDF.',
      ),
    },
    {
      name: 'Keynote',
      steps: tx('On a Mac: File → Export To → PDF. On iPhone or iPad: ··· → Export → PDF.'),
    },
    {
      name: 'Canva',
      steps: tx('Share → Download → File type: PDF Standard → Download.'),
    },
  ];
}

/**
 * The "Google Slides / Keynote / Canva" chips and the box that shows one guide at a time.
 * Tapping a chip opens its guide; tapping the same chip again closes it.
 */
function saveAsPdfGuideSection() {
  const guideBox = h('div', { class: 'guide', hidden: true, 'aria-live': 'polite' });
  let openGuideName = null;

  const chips = saveAsPdfGuides().map((guide) => {
    const chip = h('button', {
      class: 'chip',
      type: 'button',
      'aria-expanded': 'false',
      text: guide.name,
    });

    chip.addEventListener('click', () => {
      const wasAlreadyOpen = openGuideName === guide.name;
      chips.forEach((otherChip) => otherChip.setAttribute('aria-expanded', 'false'));

      if (wasAlreadyOpen) {
        openGuideName = null;
        guideBox.hidden = true;
        return;
      }

      openGuideName = guide.name;
      chip.setAttribute('aria-expanded', 'true');
      guideBox.replaceChildren(h('strong', { text: guide.name }), h('span', { text: guide.steps }));
      guideBox.hidden = false;
    });
    return chip;
  });

  return h(
    'div',
    { class: 'guides' },
    h('p', {
      class: 'small muted',
      text: tx('Made in Google Slides, Keynote or Canva? Save it as a PDF first:'),
    }),
    h('div', { class: 'chips' }, chips),
    guideBox,
  );
}

function chooseFileButton() {
  return h(
    'button',
    { class: 'drop', type: 'button', onclick: openFilePicker },
    icon('upload', 32),
    h('span', { class: 'drop-title', text: tx('Choose a presentation') }),
    h('span', { class: 'drop-sub desk', text: tx('or drop it here') }),
    h('span', { class: 'drop-sub', text: tx('PowerPoint, PDF or pictures') }),
    h('span', {
      class: 'drop-small',
      text: tx(
        'It stays on this device. Nothing is uploaded. Works for files someone just sent you, too.',
      ),
    }),
  );
}

function howItWorksCard() {
  const steps = howItWorksSteps().map((step, index) =>
    h(
      'li',
      null,
      h('span', { class: 'n', 'aria-hidden': 'true', text: String(index + 1) }),
      h(
        'span',
        { class: 'step' },
        h('strong', { text: step.title }),
        h('span', { text: step.text }),
      ),
    ),
  );

  return h(
    'section',
    { class: 'card steps', 'aria-labelledby': 'how' },
    h('h2', { id: 'how', text: tx('How it works') }),
    h('ol', null, steps),
  );
}

/** The keyboard cheat sheet. Only shown on wide screens (CSS class "desk"). */
function keyboardShortcutsCard() {
  const shortcuts = [
    ['→', tx('next')],
    ['←', tx('back')],
    ['F', tx('full screen')],
    ['B', tx('black screen')],
    ['Esc', tx('end')],
  ];

  return h(
    'section',
    { class: 'card keys desk' },
    h('h2', { text: tx('Keys') }),
    h(
      'div',
      { class: 'keylist' },
      shortcuts.map(([key, meaning]) => h('span', null, h('kbd', { text: key }), ' ', meaning)),
    ),
  );
}

/** The start page: choose a file, with the three steps beside it. */
function renderHome() {
  currentView = 'home';

  const errorNote = lastErrorMessage
    ? h('p', { class: 'note-error', role: 'alert', text: lastErrorMessage })
    : null;

  app.replaceChildren(
    h(
      'div',
      { class: 'page home' },
      topBar(),
      h(
        'div',
        { class: 'home-grid' },
        h(
          'div',
          { class: 'home-main' },
          h('p', {
            class: 'lead',
            text: tx('Show your slides on any TV, without a cable, an account or PowerPoint.'),
          }),
          errorNote,
          chooseFileButton(),
          saveAsPdfGuideSection(),
        ),
        h('aside', { class: 'home-side' }, howItWorksCard(), keyboardShortcutsCard()),
      ),
      footer(),
    ),
  );
}

/** Shown while a file is being read and drawn. */
function renderLoading(fileName) {
  currentView = 'loading';

  app.replaceChildren(
    h(
      'div',
      { class: 'page' },
      topBar(),
      h(
        'div',
        { class: 'loading', role: 'status' },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }),
        h('p', null, tx('Opening'), ' ', h('strong', { text: fileName }), '…'),
        h('p', {
          class: 'small muted',
          text: tx('Right here on this device. Nothing is uploaded.'),
        }),
      ),
    ),
  );
}

/** The file is open: shows the first slide and the big "Start presenting" button. */
function renderReady() {
  currentView = 'ready';

  function backToHome() {
    closePresentation();
    renderHome();
  }
  function chooseAnother() {
    backToHome();
    openFilePicker();
  }

  const backButton = h(
    'button',
    {
      class: 'round',
      type: 'button',
      'aria-label': tx('Choose another presentation'),
      onclick: backToHome,
    },
    icon('back'),
  );
  const firstSlidePreview = h('div', { class: 'preview', 'aria-label': tx('First slide') });
  const slideCount = openPresentation.count;
  const slideCountText = `${slideCount} ${slideCount === 1 ? tx('slide') : tx('slides')}`;

  app.replaceChildren(
    h(
      'div',
      { class: 'page ready' },
      topBar(backButton),
      h(
        'div',
        { class: 'ready-title' },
        h('span', { class: 'eyebrow', text: tx('Ready') }),
        h('h1', { text: openPresentation.name }),
      ),
      h(
        'div',
        { class: 'ready-grid' },
        h(
          'div',
          { class: 'ready-main' },
          firstSlidePreview,
          h('p', { class: 'small muted count', text: slideCountText }),
        ),
        h(
          'div',
          { class: 'ready-side' },
          h(
            'button',
            { class: 'btn big', type: 'button', onclick: () => startPresenting(0) },
            icon('play'),
            tx('Start presenting'),
          ),
          h('p', {
            class: 'small muted',
            text: tx(
              'Put your screen on the TV first: plug in the cable, or use Screen Mirroring or Cast.',
            ),
          }),
          h('p', {
            class: 'small muted phone-only',
            text: tx('Turn your phone sideways for the biggest slides.'),
          }),
          h(
            'button',
            { class: 'btn ghost', type: 'button', onclick: chooseAnother },
            tx('Choose another'),
          ),
        ),
      ),
    ),
  );

  // Wait one frame so the preview box has its real size before the slide is drawn into it.
  requestAnimationFrame(() => {
    if (!openPresentation) return;
    openPresentation.preview(firstSlidePreview).catch((error) => console.error(error));
  });
}

/* =====================================================================================
   6. Presenting
   ===================================================================================== */

/**
 * Builds the buttons that sit on top of the slide: Previous and Next (the two halves of the
 * screen), the slide counter, Full screen and End.
 *
 * Every button stops the click from reaching the stage underneath. Otherwise the stage would
 * also treat it as a tap on the slide and move one slide too many.
 */
function buildPresentingControls() {
  const withoutReachingTheStage = (action) => (event) => {
    event.stopPropagation();
    action();
  };

  const counter = h('span', { class: 'counter', 'aria-live': 'polite' });

  const previousButton = h(
    'button',
    {
      class: 'zone prev',
      type: 'button',
      'aria-label': tx('Previous slide'),
      onclick: withoutReachingTheStage(() => goBySteps(-1)),
    },
    h('span', { class: 'dot' }, icon('back')),
  );
  const nextButton = h(
    'button',
    {
      class: 'zone next',
      type: 'button',
      'aria-label': tx('Next slide'),
      onclick: withoutReachingTheStage(() => goBySteps(1)),
    },
    h('span', { class: 'dot' }, icon('next')),
  );
  const endButton = h(
    'button',
    { class: 'end', type: 'button', onclick: withoutReachingTheStage(stopPresenting) },
    tx('End'),
  );
  // iPhones don't allow web pages to go full screen, so there the button is left out.
  const fullScreenButton = document.fullscreenEnabled
    ? h(
        'button',
        {
          class: 'pill-btn',
          type: 'button',
          'aria-label': tx('Full screen'),
          onclick: withoutReachingTheStage(toggleFullScreen),
        },
        icon('full', 18),
      )
    : null;

  const element = h(
    'div',
    { class: 'controls' },
    h(
      'div',
      { class: 'ctl-top' },
      counter,
      h('div', { class: 'ctl-right' }, fullScreenButton, endButton),
    ),
    previousButton,
    nextButton,
    h('p', { class: 'ctl-hint', text: tx('Controls fade after 2 seconds · tap to show') }),
  );
  return { element, counter };
}

/** Takes away what presenting put on the stage. A PowerPoint's own slide area is kept for next time. */
function removePresentingElements() {
  for (const element of stage.querySelectorAll('.controls,.cover,.flat')) element.remove();
}

async function startPresenting(slideIndex) {
  currentView = 'present';
  currentSlideIndex = clampToSlides(slideIndex);
  isScreenBlack = false;

  presentingControls = buildPresentingControls();
  blackCover = h('div', { class: 'cover', hidden: true });
  removePresentingElements();
  stage.append(blackCover, presentingControls.element);
  stage.hidden = false;
  document.body.classList.add('presenting');
  // "inert" makes the page behind the stage unreachable by keyboard and screen readers.
  app.setAttribute('inert', '');

  // Full screen and landscape are nice to have. Some browsers refuse (iPhone, or when the
  // browser decides the tap was too long ago): presenting works without them.
  try {
    const canGoFullScreen = document.fullscreenEnabled && !document.fullscreenElement;
    if (canGoFullScreen) await stage.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    /* fine without */
  }
  tryQuietly(() => {
    const canLockOrientation = screen.orientation && screen.orientation.lock;
    if (canLockOrientation) screen.orientation.lock('landscape').catch(() => {});
  });

  await showCurrentSlide();
  showControlsBriefly();
  // Focus goes to the stage so the arrow keys work straight away.
  stage.focus({ preventScroll: true });
}

/** Ends presenting and goes back to the Ready screen, with the file still open. */
async function stopPresenting() {
  if (currentView !== 'present') return;
  currentView = 'ready';
  clearTimeout(hideControlsTimer);

  try {
    if (document.fullscreenElement) await document.exitFullscreen();
  } catch {
    /* fine without */
  }
  tryQuietly(() => {
    const canUnlockOrientation = screen.orientation && screen.orientation.unlock;
    if (canUnlockOrientation) screen.orientation.unlock();
  });

  removePresentingElements();
  stage.hidden = true;
  document.body.classList.remove('presenting');
  app.removeAttribute('inert');
  renderReady();
}

/** Updates the "3 / 12" counter and draws the current slide. */
async function showCurrentSlide() {
  if (!openPresentation) return;
  presentingControls.counter.textContent = `${currentSlideIndex + 1} / ${openPresentation.count}`;
  try {
    await openPresentation.show(currentSlideIndex);
  } catch (error) {
    console.error(error);
  }
}

/**
 * Moves forward (+1) or back (-1).
 * While the screen is black, the first press only brings the slide back: it does not move on.
 */
function goBySteps(steps) {
  if (currentView !== 'present' || !openPresentation) return;
  if (isScreenBlack) {
    setScreenBlack(false);
    return;
  }

  const targetIndex = clampToSlides(currentSlideIndex + steps);
  showControlsBriefly();
  if (targetIndex === currentSlideIndex) return; // already on the first or last slide

  currentSlideIndex = targetIndex;
  showCurrentSlide();
}

/** Jumps straight to a slide (the Home and End keys). */
function goToSlide(slideIndex) {
  if (currentView !== 'present') return;
  currentSlideIndex = clampToSlides(slideIndex);
  showCurrentSlide();
  showControlsBriefly();
}

function setScreenBlack(shouldBeBlack) {
  isScreenBlack = shouldBeBlack;
  if (blackCover) blackCover.hidden = !shouldBeBlack;
}

/** Shows the controls, then lets them fade. Every tap, key press or mouse movement restarts the wait. */
function showControlsBriefly() {
  stage.classList.add('show-ctl');
  clearTimeout(hideControlsTimer);
  hideControlsTimer = setTimeout(() => stage.classList.remove('show-ctl'), CONTROLS_VISIBLE_MS);
}

function toggleFullScreen() {
  tryQuietly(() => {
    if (document.fullscreenElement) document.exitFullscreen();
    else stage.requestFullscreen({ navigationUI: 'hide' });
  });
}

/** Fits the slide to the screen again after the window changed size or went full screen. */
function refitSlide() {
  if (currentView !== 'present' || !openPresentation) return;
  if (openPresentation.fit) openPresentation.fit();
  else showCurrentSlide(); // PDFs and pictures are simply drawn again at the new size
}

/* =====================================================================================
   7. Input: taps and swipes, keyboard and clickers, drag and drop
   ===================================================================================== */

/* ---------------- taps and swipes on the slide ---------------- */

// The stage must be focusable to receive key presses, but should not be a stop for the Tab key.
stage.tabIndex = -1;

// Where and when the finger (or mouse button) went down, to tell a tap from a swipe on release.
let pointerDownAt = null;

stage.addEventListener('pointerdown', (event) => {
  pointerDownAt = { x: event.clientX, y: event.clientY, time: Date.now() };
});

stage.addEventListener('pointerup', (event) => {
  if (!pointerDownAt || currentView !== 'present') return;

  const movedX = event.clientX - pointerDownAt.x;
  const movedY = event.clientY - pointerDownAt.y;
  const heldForMs = Date.now() - pointerDownAt.time;
  pointerDownAt = null;

  const wasOnAButton = event.target.closest('button');
  if (wasOnAButton) return; // the button's own click handler deals with it

  const isSwipe = Math.abs(movedX) > SWIPE_MIN_DISTANCE && Math.abs(movedX) > Math.abs(movedY);
  if (isSwipe) {
    // Like turning a page: swiping left brings the next slide.
    goBySteps(movedX < 0 ? 1 : -1);
    return;
  }

  const isTap =
    Math.abs(movedX) < TAP_MAX_MOVEMENT &&
    Math.abs(movedY) < TAP_MAX_MOVEMENT &&
    heldForMs < TAP_MAX_DURATION_MS;
  if (isTap) {
    // A tap: right half = next, left half = back.
    const isOnRightHalf = event.clientX > window.innerWidth / 2;
    goBySteps(isOnRightHalf ? 1 : -1);
  }
});

stage.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'mouse') showControlsBriefly();
});

/* ---------------- keyboard and clickers ---------------- */

document.addEventListener('keydown', (event) => {
  // Leave browser and system shortcuts (Ctrl+R, Alt+Tab, Cmd+W ...) alone.
  const isShortcut = event.altKey || event.ctrlKey || event.metaKey;
  if (currentView !== 'present' || isShortcut) return;

  const key = event.key;

  // Esc leaves full screen first (most browsers do that themselves), then ends on the next press.
  // It is the only key whose normal browser behaviour is kept.
  if (key === 'Escape') {
    if (document.fullscreenElement) tryQuietly(() => document.exitFullscreen());
    else stopPresenting();
    return;
  }

  let action = null;
  if (NEXT_KEYS.includes(key)) action = () => goBySteps(1);
  else if (BACK_KEYS.includes(key)) action = () => goBySteps(-1);
  else if (key === 'Home') action = () => goToSlide(0);
  else if (key === 'End') action = () => goToSlide(openPresentation.count - 1);
  else if (FULL_SCREEN_KEYS.includes(key)) action = toggleFullScreen;
  else if (BLACK_SCREEN_KEYS.includes(key)) {
    action = () => {
      setScreenBlack(!isScreenBlack);
      showControlsBriefly();
    };
  }
  if (!action) return;

  // Stop the browser's own reaction to the key (Space scrolling, Backspace going back, F5 reloading).
  event.preventDefault();
  action();
});

/* ---------------- window size and full screen ---------------- */

document.addEventListener('fullscreenchange', () => {
  if (currentView !== 'present') return;
  showControlsBriefly();
  setTimeout(refitSlide, REFIT_DELAY_AFTER_FULLSCREEN_MS);
});

// A window being dragged to a new size fires "resize" many times: only refit once it settles.
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(refitSlide, REFIT_DELAY_AFTER_RESIZE_MS);
});

/* ---------------- drag and drop (laptops) ---------------- */

function canDropFilesNow() {
  return currentView === 'home' || currentView === 'ready';
}

function isDraggingFiles(event) {
  const draggedTypes = Array.from((event.dataTransfer && event.dataTransfer.types) || []);
  return draggedTypes.includes('Files');
}

// "dragenter" and "dragleave" fire for every element the pointer crosses, so they are counted:
// the page is only "not being dragged over" when the count is back at zero.
let dragEnterCount = 0;

document.addEventListener('dragenter', (event) => {
  if (!canDropFilesNow() || !isDraggingFiles(event)) return;
  event.preventDefault();
  dragEnterCount++;
  document.body.classList.add('dragging');
});

document.addEventListener('dragleave', () => {
  dragEnterCount = Math.max(0, dragEnterCount - 1);
  if (!dragEnterCount) document.body.classList.remove('dragging');
});

// Without this, the browser refuses the drop and opens the file itself instead.
document.addEventListener('dragover', (event) => {
  if (canDropFilesNow()) event.preventDefault();
});

document.addEventListener('drop', (event) => {
  dragEnterCount = 0;
  document.body.classList.remove('dragging');
  if (!canDropFilesNow()) return;

  event.preventDefault();
  const droppedFiles = event.dataTransfer && event.dataTransfer.files;
  if (droppedFiles && droppedFiles.length) openFiles(droppedFiles);
});

/* =====================================================================================
   8. Start
   ===================================================================================== */

renderHome();

// Offline after the first visit (the libraries are cached too, so it works on a venue with bad
// Wi-Fi). When you change any file, bump VERSION in sw.js so phones pick up the new one.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// For the browser tests only (dev/smoke.test.mjs). The page itself never uses this.
window.__present = {
  get doc() {
    return openPresentation;
  },
  get view() {
    return currentView;
  },
  get current() {
    return currentSlideIndex;
  },
  openFiles,
};
