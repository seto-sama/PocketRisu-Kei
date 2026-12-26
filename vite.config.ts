import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import wasm from 'vite-plugin-wasm'
import tailwindcss from '@tailwindcss/vite'
import { localFontsPlugin } from './vite.localFonts.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { tokenizerAssetMiddleware } from './server/tokenizerAssets.js'

const browserCompatibleNodeImporters = ['/node_modules/@browsermt/bergamot-translator/', '/node_modules/wasmoon/']

function isExpectedBrowserExternalization(warning: { message: string }) {
  const message = warning.message.replaceAll('\\', '/')
  return (
    message.includes('has been externalized for browser compatibility') &&
    browserCompatibleNodeImporters.some(importer => message.includes(importer))
  )
}

const rolldownOptions = {
  checks: {
    // WASM parsing makes build timing warnings noisy.
    bundlerTimings: false,
    ineffectiveDynamicImport: false,
  },
  experimental: {
    // Skip compiling unused @lucide/svelte icons to reduce build time.
    lazyBarrel: true,
  },
}

export default defineConfig({
  plugins: [
    localFontsPlugin(),
    {
      name: 'pocketrisu-tokenizer-assets',
      configureServer(server) {
        server.middlewares.use(tokenizerAssetMiddleware(server.config.publicDir))
      },
      configurePreviewServer(server) {
        server.middlewares.use(tokenizerAssetMiddleware(resolve(server.config.root, server.config.build.outDir)))
      },
    },
    {
      // The translator's worker loads these by name from its own folder, so they must keep their names.
      name: 'pocketrisu-bergamot-assets',
      generateBundle() {
        for (const name of ['bergamot-translator-worker.js', 'bergamot-translator-worker.wasm']) {
          const source = readFileSync(resolve('node_modules/@browsermt/bergamot-translator/worker', name))
          this.emitFile({ type: 'asset', fileName: `assets/${name}`, source })
        }
      },
    },
    svelte(),
    tailwindcss(),
    wasm(),
  ],
  clearScreen: false,
  build: {
    sourcemap: true,
    chunkSizeWarningLimit: 2500,
    rolldownOptions: {
      ...rolldownOptions,
      onwarn(warning, handler) {
        // These WASM libraries guard their Node.js-only imports at runtime.
        if (isExpectedBrowserExternalization(warning)) return
        handler(warning)
      },
    },
  },
  optimizeDeps: {
    exclude: ['@browsermt/bergamot-translator'],
  },
  resolve: {
    alias: {
      src: '/src',
      $lib: '/src/lib',
    },
  },
  worker: {
    format: 'es',
    rolldownOptions,
  },
})
