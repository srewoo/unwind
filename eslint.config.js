import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['vendor/', 'brag-output*/', 'dist/', 'node_modules/', 'test-results/', 'playwright-report/'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser, chrome: 'readonly' } },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error', 'prefer-const': 'error', 'no-eval': 'error', 'no-implied-eval': 'error',
      'no-alert': 'error', // blocks the page; use src/ui/dialog.js
      'max-lines': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
    },
  },
  { files: ['scripts/**', 'tests/**', 'evals/**', '*.config.js'], languageOptions: { globals: globals.node }, rules: { 'max-lines': 'off' } },
];
