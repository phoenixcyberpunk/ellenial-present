/*! Present · an Ellenial app · AGPL-3.0 · https://github.com/phoenixcyberpunk/ellenial-present */

/*
 * open-files.js: turns the files someone chose into an open presentation.
 *
 *   1. chooseWhatToOpen()   looks at the files and decides what to open (or why it can't)
 *   2. readPresentation()   reads it with the right "reader": PDF, pictures or PowerPoint
 *   3. closePresentation()  frees the memory again
 *
 * Every reader returns the same shape (OpenPresentation, described in shared.js), so the rest of
 * the app never needs to know which kind of file it is showing.
 *
 * The file never leaves this device: it is read here, drawn here, and dropped when the tab closes.
 */
import { h, stage, state, tryQuietly, tx } from './shared.js';

const PDFJS_URL = '/vendor/pdfjs/pdf.min.mjs';
const PDFJS_WORKER_URL = '/vendor/pdfjs/pdf.worker.min.mjs';
const PPTX_RENDERER_URL = '/vendor/pptx-renderer/aiden0z-pptx-renderer.browser.es.js';

const MAX_TOTAL_FILE_BYTES = 400 * 1024 * 1024; // 400 MB for everything chosen at once
const DEFAULT_SLIDE_ASPECT = 16 / 9;

// PDF pages are drawn at the screen's pixel density so text is sharp, but never above this:
// a denser canvas uses a lot of memory and nobody can see the difference on a TV.
const MAX_PDF_PIXEL_DENSITY = 2.5;
const MAX_CACHED_PDF_PAGES = 8;
const FALLBACK_PREVIEW_WIDTH = 480;
const FALLBACK_PREVIEW_HEIGHT = 270;

const POWERPOINT_EXTENSIONS = ['pptx', 'ppsx', 'pptm', 'ppsm', 'potx', 'potm'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic'];

/** The kinds of file the file picker offers. */
export const FILE_PICKER_ACCEPT =
  '.pptx,.ppsx,.pptm,.potx,.pdf,application/pdf,image/*,.ppt,.key,.odp';

/* ---------------- deciding what to open ---------------- */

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

/**
 * Looks at the chosen files and decides what to open.
 *
 * One PowerPoint or PDF wins over pictures: if both are chosen, the pictures are ignored.
 * With only pictures, they become the slides.
 *
 * @returns {{ problem: string } | { documentFile: File | undefined, documentKind: string | null, pictures: File[], loadingName: string }}
 *   `problem` is a message for the person when nothing here can be opened.
 */
export function chooseWhatToOpen(files) {
  const pictures = files.filter((file) => kindOf(file) === 'image');
  const documentFile = files.find((file) => kindOf(file) !== 'image');
  const documentKind = documentFile ? kindOf(documentFile) : null;

  const isUnsupportedDocument = documentFile && !['pptx', 'pdf'].includes(documentKind);
  if (isUnsupportedDocument) return { problem: CANNOT_OPEN_MESSAGES[documentKind]() };

  const totalBytes = files.reduce((sum, file) => sum + (file.size || 0), 0);
  if (totalBytes > MAX_TOTAL_FILE_BYTES) {
    return { problem: tx('That file is very large. Try a smaller copy, or save it as a PDF.') };
  }

  const loadingName = documentFile
    ? documentFile.name
    : pictures.length === 1
      ? pictures[0].name
      : picturesLabel(pictures.length);
  return { documentFile, documentKind, pictures, loadingName };
}

/**
 * Reads what chooseWhatToOpen() decided on, with the reader for that kind of file.
 * @returns {Promise<OpenPresentation>}
 */
export function readPresentation({ documentFile, documentKind, pictures }) {
  if (documentKind === 'pdf') return openPdf(documentFile);
  if (documentKind === 'pptx') return openPptx(documentFile);
  return openImages(pictures);
}

/** What to tell the person when reading the file failed. */
export function messageForOpenError(error) {
  const isPasswordProtectedPdf = error && error.name === 'PasswordException';
  return isPasswordProtectedPdf
    ? tx('That PDF has a password. Open it, save a copy without the password, and try again.')
    : tx(
        'Sorry, I couldn’t open that file. If it’s a PowerPoint file, try saving it as a PDF and open that instead.',
      );
}

/* ---------------- closing ---------------- */

/** Closes the open presentation, frees its memory and empties the stage. */
export function closePresentation() {
  if (state.openPresentation) tryQuietly(() => state.openPresentation.destroy());
  state.openPresentation = null;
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
      const isStillWanted = state.currentSlideIndex === pageIndex;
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
