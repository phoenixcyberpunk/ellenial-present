/*! Present · an Ellenial app · AGPL-3.0 · https://github.com/phoenixcyberpunk/ellenial-present */

/*
 * screens.js: everything you see before and after presenting.
 *
 *   - openFiles()            the one entry point for choosing files (picker and drag and drop)
 *   - shared page parts      header, settings button, help, footer
 *   - the three screens      Home, Loading, Ready
 *   - drag and drop          for laptops
 *
 * HOW THE SCREENS FOLLOW EACH OTHER
 *   home  → (a file is chosen) →  loading  →  ready  → (Start presenting) →  present
 *   present → (End or Esc) → ready          ready → (Back or Choose another) → home
 *   If the file can't be opened: loading → home, with a message.
 */
import { app, h, icon, state, tx } from './shared.js';
import {
  FILE_PICKER_ACCEPT,
  chooseWhatToOpen,
  closePresentation,
  messageForOpenError,
  readPresentation,
} from './open-files.js';
import { startPresenting } from './presenting.js';

/* =====================================================================================
   Opening files
   ===================================================================================== */

/** Goes back to the Home screen and shows why the file could not be opened. */
function showHomeWithError(message) {
  state.lastErrorMessage = message;
  renderHome();
}

/** The entry point for every way of choosing files: the file picker and drag and drop. */
export async function openFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;
  state.lastErrorMessage = '';

  const choice = chooseWhatToOpen(files);
  if (choice.problem) {
    showHomeWithError(choice.problem);
    return;
  }

  closePresentation();
  renderLoading(choice.loadingName);

  try {
    state.openPresentation = await readPresentation(choice);
    if (!state.openPresentation.count) throw new Error('empty');
    renderReady();
  } catch (error) {
    console.error(error);
    closePresentation();
    showHomeWithError(messageForOpenError(error));
  }
}

/* =====================================================================================
   Shared page parts (the same header, settings, help and footer on every screen)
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
    const canChangeLanguage = language && state.currentView === 'home';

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
   The screens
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
export function renderHome() {
  state.currentView = 'home';

  const errorNote = state.lastErrorMessage
    ? h('p', { class: 'note-error', role: 'alert', text: state.lastErrorMessage })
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
  state.currentView = 'loading';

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
  state.currentView = 'ready';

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
  const slideCount = state.openPresentation.count;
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
        h('h1', { text: state.openPresentation.name }),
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
            { class: 'btn big', type: 'button', onclick: () => startPresenting(0, renderReady) },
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
    if (!state.openPresentation) return;
    state.openPresentation.preview(firstSlidePreview).catch((error) => console.error(error));
  });
}

/* =====================================================================================
   Drag and drop (laptops)
   ===================================================================================== */

function canDropFilesNow() {
  return state.currentView === 'home' || state.currentView === 'ready';
}

function isDraggingFiles(event) {
  const draggedTypes = Array.from((event.dataTransfer && event.dataTransfer.types) || []);
  return draggedTypes.includes('Files');
}

/** Lets people drop files anywhere on the Home and Ready screens. Called once, from app.js. */
export function listenForDroppedFiles() {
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
}
