import js from '@eslint/js';
import globals from 'globals';
import svelte from 'eslint-plugin-svelte';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';
import svelteConfig from './svelte.config.js';

const NODE_BUILTINS_PATTERN = [
  'node:*',
  'fs',
  'fs/promises',
  'path',
  'os',
  'crypto',
  'worker_threads',
  'stream',
  'util',
  'child_process',
];

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', '.agents/**', '*.vsix'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...svelte.configs.recommended,
  prettier,
  ...svelte.configs.prettier,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['src/shared/**/*.ts'],
    languageOptions: {
      globals: {},
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['vscode', 'svelte', 'svelte/*', ...NODE_BUILTINS_PATTERN],
              message:
                'src/shared/ must stay environment-agnostic (no vscode, Node built-ins, or Svelte imports).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/engine/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['vscode', 'svelte', 'svelte/*', '../extension/*', '../webview/*'],
              message:
                'src/engine/ must remain pure Node.js TypeScript (no vscode, Svelte, extension, or webview imports).',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'src/extension/**/*.ts',
      'tests/**/*.ts',
      '*.mjs',
      '*.js',
      'vite.config.ts',
      'vitest.config.ts',
    ],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['src/webview/**/*.ts', 'src/webview/**/*.svelte'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['vscode', '../engine/*', '../extension/*', ...NODE_BUILTINS_PATTERN],
              message:
                'src/webview/ must not import vscode, Node built-ins, or engine/extension modules.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        svelteConfig,
      },
    },
  },
);
