import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import svelte from 'eslint-plugin-svelte'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import ts from 'typescript-eslint'
import svelteConfig from './svelte.config.js'
import commentLines from './eslint-rules/commentLines.js'

const preferConst = ['error', { destructuring: 'all', ignoreReadBeforeAssign: true }]

export default defineConfig(
  globalIgnores(['src/ts/rpack/**']),
  {
    files: ['src/**/*.{js,ts,svelte}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.browser },
    rules: {
      'prefer-const': preferConst,
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
    },
  },
  {
    files: ['src/**/*.{ts,svelte}'],
    extends: [ts.configs.recommended],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  {
    files: ['src/**/*.test.ts'],
    languageOptions: { globals: globals.node },
  },
  svelte.configs.recommended,
  svelte.configs.prettier,
  {
    files: ['src/**/*.svelte', 'src/**/*.svelte.{ts,js}'],
    languageOptions: {
      parserOptions: {
        parser: ts.parser,
        extraFileExtensions: ['.svelte'],
        svelteConfig,
      },
    },
    rules: {
      'prefer-const': 'off',
      // TypeScript resolves type-only DOM names in component scripts.
      'no-undef': 'off',
      'svelte/prefer-const': preferConst,
    },
  },
  {
    // In modules the rule flags every Map/Set inside an exported function, even local scratch collections.
    files: ['src/**/*.svelte.{ts,js}'],
    rules: { 'svelte/prefer-svelte-reactivity': 'off' },
  },
  prettier,
  {
    files: ['{server,shared,scripts}/**/*.ts'],
    languageOptions: { parser: ts.parser },
  },
  {
    // eslint-config-prettier turns curly off, so this must stay after it.
    files: ['{src,server,shared,scripts}/**/*.{js,mjs,ts,svelte}'],
    rules: { curly: ['error', 'multi-line'] },
  },
  {
    // Plugin API declarations are the public docs for plugin authors.
    files: ['{src,server,shared,scripts}/**/*.{js,mjs,ts,svelte}'],
    ignores: ['**/*.d.ts'],
    plugins: { kei: { rules: { 'comment-lines': commentLines } } },
    rules: { 'kei/comment-lines': 'error' },
  },
)
