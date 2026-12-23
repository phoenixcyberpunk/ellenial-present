/*! Present · an Ellenial app · AGPL-3.0 · https://github.com/phoenixcyberpunk/ellenial-present */

/*
 * presenting.js: the black full-screen stage.
 *
 *   - startPresenting() / stopPresenting()
 *   - moving between slides, the black screen, full screen
 *   - the controls on top of the slide, which fade after two seconds
 *   - input while presenting: taps and swipes, keyboard and clickers, window size changes
 *
 * This file does not import screens.js. It is told what to do when presenting ends.
 */
import { app, clamp, h, icon, stage, state, tryQuietly, tx } from './shared.js';

const CONTROLS_VISIBLE_MS = 2000; // the hint on screen says "2 seconds": change both together

// What counts as a tap or a swipe on the slide (in screen pixels and milliseconds).
const SWIPE_MIN_DISTANCE = 50;
const TAP_MAX_MOVEMENT = 12;
const TAP_MAX_DURATION_MS = 600;

// How long to wait after the window changes size before the slide is fitted again.
const REFIT_DELAY_AFTER_FULLSCREEN_MS = 60;
const REFIT_DELAY_AFTER_RESIZE_MS = 120;

// Clickers send PageDown / PageUp (some send arrows, "." or "b" for black).
const NEXT_KEYS = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N'];
const BACK_KEYS = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P'];
const FULL_SCREEN_KEYS = ['f', 'F', 'F5'];
const BLACK_SCREEN_KEYS = ['b', 'B', '.'];

// These exist only while presenting.
let presentingControls = null; // { element, counter }: the buttons on top of the slide
let blackCover = null; // the element that hides the slide while the screen is black
let hideControlsTimer = 0;
let whenPresentingEnds = () => {}; // set by startPresenting()

/** Keeps a slide number inside the open presentation: never before the first or after the last. */
function clampToSlides(slideIndex) {
  return clamp(slideIndex, 0, state.openPresentation.count - 1);
}

/* =====================================================================================
   Starting, stopping and moving between slides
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

/**
 * Starts presenting at the given slide (0 = first).
 * `onEnded` is called when presenting ends: screens.js passes the function that shows the Ready
 * screen. It is handed in, not imported, so this file never needs to know about the screens.
 */
export async function startPresenting(slideIndex, onEnded) {
  whenPresentingEnds = onEnded;
  state.currentView = 'present';
  state.currentSlideIndex = clampToSlides(slideIndex);
  state.isScreenBlack = false;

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
  if (state.currentView !== 'present') return;
  state.currentView = 'ready';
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
  whenPresentingEnds();
}

/** Updates the "3 / 12" counter and draws the current slide. */
async function showCurrentSlide() {
  if (!state.openPresentation) return;
  presentingControls.counter.textContent = `${state.currentSlideIndex + 1} / ${state.openPresentation.count}`;
  try {
    await state.openPresentation.show(state.currentSlideIndex);
  } catch (error) {
    console.error(error);
  }
}

/**
 * Moves forward (+1) or back (-1).
 * While the screen is black, the first press only brings the slide back: it does not move on.
 */
function goBySteps(steps) {
  if (state.currentView !== 'present' || !state.openPresentation) return;
  if (state.isScreenBlack) {
    setScreenBlack(false);
    return;
  }

  const targetIndex = clampToSlides(state.currentSlideIndex + steps);
  showControlsBriefly();
  if (targetIndex === state.currentSlideIndex) return; // already on the first or last slide

  state.currentSlideIndex = targetIndex;
  showCurrentSlide();
}

/** Jumps straight to a slide (the Home and End keys). */
function goToSlide(slideIndex) {
  if (state.currentView !== 'present') return;
  state.currentSlideIndex = clampToSlides(slideIndex);
  showCurrentSlide();
  showControlsBriefly();
}

function setScreenBlack(shouldBeBlack) {
  state.isScreenBlack = shouldBeBlack;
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
  if (state.currentView !== 'present' || !state.openPresentation) return;
  if (state.openPresentation.fit) state.openPresentation.fit();
  else showCurrentSlide(); // PDFs and pictures are simply drawn again at the new size
}

/* =====================================================================================
   Input while presenting
   ===================================================================================== */

/** Starts listening for taps, swipes, keys and window size changes. Called once, from app.js. */
export function listenForPresentingInput() {
  /* ---------------- taps and swipes on the slide ---------------- */

  // The stage must be focusable to receive key presses, but should not be a stop for the Tab key.
  stage.tabIndex = -1;

  // Where and when the finger (or mouse button) went down, to tell a tap from a swipe on release.
  let pointerDownAt = null;

  stage.addEventListener('pointerdown', (event) => {
    pointerDownAt = { x: event.clientX, y: event.clientY, time: Date.now() };
  });

  stage.addEventListener('pointerup', (event) => {
    if (!pointerDownAt || state.currentView !== 'present') return;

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
    if (state.currentView !== 'present' || isShortcut) return;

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
    else if (key === 'End') action = () => goToSlide(state.openPresentation.count - 1);
    else if (FULL_SCREEN_KEYS.includes(key)) action = toggleFullScreen;
    else if (BLACK_SCREEN_KEYS.includes(key)) {
      action = () => {
        setScreenBlack(!state.isScreenBlack);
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
    if (state.currentView !== 'present') return;
    showControlsBriefly();
    setTimeout(refitSlide, REFIT_DELAY_AFTER_FULLSCREEN_MS);
  });

  // A window being dragged to a new size fires "resize" many times: only refit once it settles.
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(refitSlide, REFIT_DELAY_AFTER_RESIZE_MS);
  });
}
