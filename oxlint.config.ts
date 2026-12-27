import js from '@eslint/js'
import { defineConfig } from 'oxlint'

// These two ESLint rules have no Oxlint equivalent.
const { 'no-dupe-args': _args, 'no-octal': _octal, ...recommended } = js.configs.recommended.rules

export default defineConfig({
  ignorePatterns: ['**/*.svelte', 'src/ts/rpack/**'],
  plugins: ['typescript'],
  jsPlugins: ['./eslint-rules/commentLines.js'],
  categories: { correctness: 'off' },
  rules: {
    curly: ['error', 'multi-line'],
    'kei/comment-lines': 'error',
  },
  overrides: [
    {
      files: ['src/**/*.ts'],
      rules: {
        ...recommended,
        'no-undef': 'off',
        'no-redeclare': 'off',
        'no-empty': ['error', { allowEmptyCatch: true }],
        'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
        'no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
        'prefer-const': ['error', { destructuring: 'all', ignoreReadBeforeAssign: true }],
        'no-var': 'error',
        'prefer-rest-params': 'error',
        'prefer-spread': 'error',
        'no-array-constructor': 'error',
        'no-unused-expressions': 'error',
        'typescript/ban-ts-comment': 'error',
        'typescript/no-duplicate-enum-values': 'error',
        'typescript/no-empty-object-type': 'error',
        'typescript/no-explicit-any': 'error',
        'typescript/no-extra-non-null-assertion': 'error',
        'typescript/no-misused-new': 'error',
        'typescript/no-namespace': 'error',
        'typescript/no-non-null-asserted-optional-chain': 'error',
        'typescript/no-require-imports': 'error',
        'typescript/no-this-alias': 'error',
        'typescript/no-unnecessary-type-constraint': 'error',
        'typescript/no-unsafe-declaration-merging': 'error',
        'typescript/no-unsafe-function-type': 'error',
        'typescript/no-wrapper-object-types': 'error',
        'typescript/prefer-as-const': 'error',
        'typescript/prefer-namespace-keyword': 'error',
        'typescript/triple-slash-reference': 'error',
      },
    },
    {
      files: ['**/*.d.ts'],
      rules: { 'kei/comment-lines': 'off' },
    },
    {
      files: ['src/ts/download.ts', 'src/ts/process/processzip.ts'],
      rules: { 'no-control-regex': 'off' },
    },
    {
      files: ['src/ts/plugins/apiV3/risuai.d.ts'],
      rules: { 'typescript/no-explicit-any': 'off', 'typescript/no-unsafe-function-type': 'off' },
    },
  ],
})
