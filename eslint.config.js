import babel from '@babel/eslint-parser'
import js from '@eslint/js'
import svelte from 'eslint-plugin-svelte'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import kei from './eslint-rules/commentLines.js'

export default defineConfig({
  files: ['src/**/*.svelte'],
  extends: [js.configs.recommended, svelte.configs.recommended, svelte.configs.prettier],
  plugins: { kei },
  languageOptions: {
    globals: globals.browser,
    parserOptions: {
      parser: babel,
      requireConfigFile: false,
      babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins: ['typescript'] } },
    },
  },
  rules: {
    // TypeScript checks names and unused locals, including references in type annotations.
    'no-undef': 'off',
    'no-unused-vars': 'off',
    'no-empty': ['error', { allowEmptyCatch: true }],
    'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
    'svelte/prefer-const': ['error', { destructuring: 'all', ignoreReadBeforeAssign: true }],
    curly: ['error', 'multi-line'],
    'kei/comment-lines': 'error',
  },
})
