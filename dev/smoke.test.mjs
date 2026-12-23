/*
 * Smoke test for Present: opens the real app in Chrome and walks through what a person does.
 *
 * It answers one question: "does the app still behave the same after my change?"
 * It needs Google Chrome installed. Run it with:   npm --prefix dev test
 *
 * Good to know when adding checks:
 * - The app's Content-Security-Policy forbids eval, so Playwright's waitForFunction does not work.
 *   Use waitUntil() below, which asks the page again and again instead.
 * - window.__present (end of app.js) exposes the app's state for these checks only.
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startServer } from './server.mjs';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

let server;
let origin;
let browser;
let page;
let pageErrors;

before(async () => {
  ({ server, origin } = await startServer(0));
  browser = await chromium.launch({ channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  server?.close();
});

beforeEach(async () => {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(10_000);
  pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });
  await page.goto(`${origin}/?lang=en`);
});

/* ---------------- helpers ---------------- */

const appState = () =>
  page.evaluate(() => ({
    view: window.__present.view,
    current: window.__present.current,
    slideCount: window.__present.doc ? window.__present.doc.count : null,
    name: window.__present.doc ? window.__present.doc.name : null,
  }));

/** Asks `read` again and again until `isDone(value)` is true, then returns the value. */
async function waitUntil(read, isDone, description) {
  const deadline = Date.now() + 15_000;
  let value;
  while (Date.now() < deadline) {
    value = await read();
    if (isDone(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`Timed out waiting for: ${description}. Last value: ${JSON.stringify(value)}`);
}

/** Clicks the big "Choose a presentation" button and picks files in the dialog that opens. */
async function chooseFiles(...names) {
  const [fileDialog] = await Promise.all([page.waitForEvent('filechooser'), page.click('.drop')]);
  await fileDialog.setFiles(names.map(fixture));
}

async function openAndWaitUntilReady(...names) {
  await chooseFiles(...names);
  return waitUntil(appState, (state) => state.view === 'ready', 'the Ready screen');
}

async function startPresenting() {
  await page.click('button.btn.big');
  await waitUntil(appState, (state) => state.view === 'present', 'presenting to start');
}

const counterText = () => page.textContent('.counter');
const waitForCounter = (expected) =>
  waitUntil(counterText, (text) => text === expected, `counter "${expected}"`);

/** Esc leaves full screen first and ends on the next press, so press until presenting has ended. */
async function pressEscapeUntilEnded() {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.keyboard.press('Escape');
    await new Promise((resolve) => setTimeout(resolve, 150));
    if ((await appState()).view === 'ready') return;
  }
  assert.fail('Escape did not end the presentation');
}

/* ---------------- the checks ---------------- */

test('the start page shows in English and in Swedish', async () => {
  assert.match(await page.textContent('.lead'), /Show your slides on any TV/);
  assert.equal(await page.getAttribute('html', 'lang'), 'en');

  await page.goto(`${origin}/?lang=sv`);
  assert.match(await page.textContent('.lead'), /Visa dina bilder/);
  assert.equal(await page.getAttribute('html', 'lang'), 'sv');
  assert.deepEqual(pageErrors, []);
});

test('an old .ppt file gets a friendly message instead of opening', async () => {
  await chooseFiles('old-deck.ppt');
  const message = await waitUntil(
    () => page.textContent('.note-error').catch(() => null),
    (text) => Boolean(text),
    'the error message',
  );
  assert.match(message, /old PowerPoint file/);
  assert.equal((await appState()).view, 'home');
});

test('a PDF opens, and every way of moving between slides works', async () => {
  const ready = await openAndWaitUntilReady('three-pages.pdf');
  assert.equal(ready.slideCount, 3);
  assert.equal(ready.name, 'three-pages.pdf');
  assert.match(await page.textContent('.count'), /3 slides/);
  await waitUntil(
    () => page.locator('.preview canvas').count(),
    (count) => count === 1,
    'the first-slide preview',
  );

  await startPresenting();
  await waitForCounter('1 / 3');
  await waitUntil(
    () => page.locator('#stage .flat canvas').count(),
    (count) => count === 1,
    'the slide to be drawn',
  );

  await page.keyboard.press('ArrowRight');
  await waitForCounter('2 / 3');
  await page.keyboard.press('PageDown'); // what a clicker sends
  await waitForCounter('3 / 3');
  await page.keyboard.press('ArrowRight'); // already on the last slide: stays there
  await waitForCounter('3 / 3');
  await page.keyboard.press('Home');
  await waitForCounter('1 / 3');
  await page.keyboard.press('End');
  await waitForCounter('3 / 3');
  await page.keyboard.press('ArrowLeft');
  await waitForCounter('2 / 3');

  // B blacks the screen. The next "go" key only brings the slide back; it does not move on.
  await page.keyboard.press('b');
  assert.equal(await page.isHidden('#stage .cover'), false);
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.isHidden('#stage .cover'), true);
  await waitForCounter('2 / 3');

  // A tap on the right half goes forward, on the left half back.
  await page.mouse.click(1000, 360);
  await waitForCounter('3 / 3');
  await page.mouse.click(200, 360);
  await waitForCounter('2 / 3');

  await pressEscapeUntilEnded();
  assert.equal(await page.isHidden('#stage'), true);
  assert.equal((await appState()).slideCount, 3, 'the file is still open after ending');
  assert.deepEqual(pageErrors, []);
});

test('the controls fade about two seconds after the last action', async () => {
  await openAndWaitUntilReady('three-pages.pdf');
  await startPresenting();
  const controlsAreShown = () =>
    page.evaluate(() => document.getElementById('stage').classList.contains('show-ctl'));

  // The controls appear once the first slide is drawn, then fade by themselves.
  await waitUntil(controlsAreShown, (shown) => shown === true, 'the controls to appear');
  const shownAt = Date.now();
  await waitUntil(controlsAreShown, (shown) => shown === false, 'the controls to fade');
  const visibleForMs = Date.now() - shownAt;
  assert.ok(visibleForMs > 1500 && visibleForMs < 3500, `visible for ${visibleForMs} ms`);
});

test('pictures open in the order of their numbers, not the alphabet', async () => {
  const ready = await openAndWaitUntilReady('photo-10.png', 'photo-1.png', 'photo-2.png');
  assert.equal(ready.slideCount, 3);
  assert.equal(ready.name, '3 pictures');

  await startPresenting();
  await waitForCounter('1 / 3');
  await page.keyboard.press('End');
  await waitForCounter('3 / 3');
  const lastPictureLabel = await page.getAttribute('#stage .flat img', 'alt');
  assert.equal(lastPictureLabel, 'Slide 3');
  assert.deepEqual(pageErrors, []);
});

test('a PowerPoint file opens and moves to the next slide', async () => {
  const ready = await openAndWaitUntilReady('deck.pptx');
  assert.equal(ready.slideCount, 2);
  assert.equal(ready.name, 'deck.pptx');

  await startPresenting();
  await waitForCounter('1 / 2');
  await page.keyboard.press('ArrowRight');
  await waitForCounter('2 / 2');
  assert.match(await page.textContent('#stage .pptx-host'), /Test slide 2/);
  assert.deepEqual(pageErrors, []);
});

test('"Choose another" on the Ready screen goes back to the start page', async () => {
  await openAndWaitUntilReady('three-pages.pdf');
  await page.click('button[aria-label="Choose another presentation"]');
  const state = await appState();
  assert.equal(state.view, 'home');
  assert.equal(state.slideCount, null);
});

test('a file dropped on the page is opened like a chosen one', async () => {
  // Builds a drop the way a browser does, with a file whose ending Present can't open.
  await page.evaluate(() => {
    const dropped = new DataTransfer();
    dropped.items.add(new File(['x'], 'old-deck.ppt'));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dropped, cancelable: true }));
  });
  const message = await waitUntil(
    () => page.textContent('.note-error').catch(() => null),
    (text) => Boolean(text),
    'the error message',
  );
  assert.match(message, /old PowerPoint file/);
});

test('every file of the app is in the offline list in sw.js', async () => {
  // Without this, a new file works online but is missing for phones that use Present offline.
  const appFolder = new URL('..', import.meta.url);
  const serviceWorker = await readFile(new URL('sw.js', appFolder), 'utf8');
  const ownFiles = (await readdir(appFolder)).filter(
    (name) => /\.(js|css|html|webmanifest)$/.test(name) && name !== 'sw.js',
  );

  const missing = ownFiles.filter((name) => !serviceWorker.includes(`'${name}'`));
  assert.deepEqual(missing, [], 'add these to FILES in sw.js and bump VERSION');
});
