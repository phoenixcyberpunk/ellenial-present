/*
 * ESLint looks for mistakes a formatter can't see: a variable that is never used, a name that
 * doesn't exist, the same key twice in a list of translations.
 *
 * Run it with:   npm --prefix dev run lint
 */
import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    // Not ours to change: other people's code, and the shared Ellenial files that are copied
    // unchanged between the apps.
    ignores: ['vendor/**', 'ellenial-*.js', 'visit-counter.js', 'dev/node_modules/**'],
  },

  js.configs.recommended,

  {
    rules: {
      // `catch (error) { /* fine without */ }` is used on purpose for nice-to-have features.
      'no-unused-vars': ['error', { caughtErrors: 'none' }],
      'prefer-const': 'error',
      // `value == null` is the one allowed loose comparison: it means "null or undefined".
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },

  {
    // The app itself: five small files that import each other (see the top of app.js).
    files: ['app.js', 'shared.js', 'open-files.js', 'screens.js', 'presenting.js'],
    languageOptions: { sourceType: 'module', globals: globals.browser },
  },
  { files: ['lang.js'], languageOptions: { sourceType: 'script', globals: globals.browser } },
  { files: ['sw.js'], languageOptions: { sourceType: 'script', globals: globals.serviceworker } },
  { files: ['dev/**/*.mjs'], languageOptions: { sourceType: 'module', globals: globals.node } },
  {
    // The smoke test also contains small pieces of code that run inside the browser page.
    files: ['dev/smoke.test.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
];
