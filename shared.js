/*! Present · an Ellenial app · AGPL-3.0 · https://github.com/phoenixcyberpunk/ellenial-present */

/*
 * shared.js: what every other file needs.
 *
 *   - tx()         translates a text
 *   - app, stage   the two areas of the page
 *   - state        what the app remembers right now
 *   - h(), icon()  build page elements
 *   - small helpers
 *
 * This file imports nothing from the other files, so it can never be part of a circle.
 */

/** Translates an English text to the chosen language. Comes from lang.js. */
export const tx = window.tx || ((englishText) => englishText);

export const app = document.getElementById('app'); // the normal pages: Home, Loading, Ready
export const stage = document.getElementById('stage'); // the black full-screen area for presenting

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

/**
 * What the app remembers right now. One shared object, because a file can read what another file
 * exports but not change it: every file changes these through `state.something = ...`.
 */
export const state = {
  /** @type {OpenPresentation | null} */
  openPresentation: null,

  /** Which screen is showing. @type {'home' | 'loading' | 'ready' | 'present'} */
  currentView: 'home',

  currentSlideIndex: 0, // 0 = the first slide
  isScreenBlack: false, // the "B" key: a black screen over the slide
  lastErrorMessage: '', // shown on the Home screen after a file could not be opened
};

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
export function h(tagName, attributes, ...children) {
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
export function clamp(value, lowest, highest) {
  return Math.max(lowest, Math.min(value, highest));
}

/** Runs something that is nice to have but allowed to fail (older browsers, blocked features). */
export function tryQuietly(action) {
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

export function icon(name, size = 22) {
  const svg =
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON_SHAPES[name]}</svg>`;
  return h('span', { class: 'ic', 'aria-hidden': 'true', html: svg });
}
