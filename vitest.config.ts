import { svelte } from "@sveltejs/vite-plugin-svelte"
import { defineConfig } from 'vitest/config'
import { localFontsPlugin } from './vite.localFonts.ts'
import { lucideIconImportsPlugin } from './vitest.lucideIcons.ts'

export default defineConfig({
  plugins: [
    lucideIconImportsPlugin(),
    localFontsPlugin(),
    svelte(),
  ],
  resolve: {
    alias: {
      src: '/src',
    },
    conditions: ['browser'],
  },
  test: {
    pool: 'threads',
    expect: { poll: { interval: 5 } },
    setupFiles: ['vitest.setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'client',
          // DOM tests opt in with @vitest-environment happy-dom; enable iframe loading
          // so plugin hosts can append bare iframes without happy-dom errors.
          environment: 'node',
          environmentOptions: { happyDOM: { settings: { enableIframePageLoading: true } } },
          include: ['src/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'server',
          environment: 'node',
          include: ['server/**/*.test.ts', 'shared/**/*.test.ts'],
          setupFiles: ['vitest.setup.server.ts'],
          testTimeout: 30_000,
        },
      },
    ],
    // The compat suite remains separate because it has longer hook timeouts.
    exclude: ['node_modules/**', '**/*.compat.test.ts'],
  },
})
