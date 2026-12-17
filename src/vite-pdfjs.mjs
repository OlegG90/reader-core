import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The pdf.js assets (the worker, the layer CSS, the cmaps, the standard
 * fonts and the image decoders) live in the vendored foliate-js tree, but a bundler cannot discover
 * them from `pdf.js` alone: Vite turns its relative `new URL(...)` into a glob
 * that matches nothing in a build, so the files never reach `dist`.
 * This plugin bridges that gap for apps that bundle reader-core: in a build it
 * emits every asset (except the already-bundled `pdf.mjs` and the source maps)
 * under `pdfjs/`, and in dev it serves the same folder at `/pdfjs/`.
 * The vendored `pdf.js` asks for exactly those paths, so app and plugin meet
 * at `/pdfjs/` with no further configuration.
 *
 * Plain JavaScript, not TypeScript: Node loads the app's `vite.config` before
 * Vite's transpiler exists, and it refuses to strip types from a `.ts` file
 * inside `node_modules`.
 */

/** The folder the vendored pdf.js assets ship in. */
const ASSETS_DIR = fileURLToPath(new URL('./vendor/foliate-js/vendor/pdfjs/', import.meta.url))

/** Assets a build does not need: `pdf.mjs` is bundled as a chunk, maps are debug-only. */
const skipped = rel => rel === 'pdf.mjs' || rel.endsWith('.map')

/** Every asset file below the folder, as `/`-separated paths relative to it. */
function assetFiles(dir = ASSETS_DIR, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return assetFiles(full, base)
    const rel = full.slice(base.length).split('\\').join('/')
    return skipped(rel) ? [] : [rel]
  })
}

const CONTENT_TYPES = {
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
}

/** The plugin `vite.config` adds so `/pdfjs/` exists in dev and in the build. */
export function pdfjsAssets() {
  // Emitting is build-only: in serve mode there is no bundle to emit into, and
  // Vite warns about every emitFile call. Dev is served by configureServer below.
  let isBuild = true
  return {
    name: 'reader-core-pdfjs-assets',
    configResolved(config) {
      isBuild = config.command === 'build'
    },
    /** Emits the assets into the bundle under `pdfjs/`, keeping their folders. */
    buildStart() {
      if (!isBuild) return
      for (const rel of assetFiles()) {
        this.emitFile({ type: 'asset', fileName: `pdfjs/${rel}`, source: readFileSync(join(ASSETS_DIR, rel)) })
      }
    },
    /** Serves the same folder at `/pdfjs/` while the dev server runs. */
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/pdfjs/')) return next()
        const rel = decodeURIComponent(req.url.slice('/pdfjs/'.length).split('?')[0])
        // Under `/pdfjs/` only the assets themselves are answered; anything else
        // (a path leaving the folder, a skipped file, a miss) is a 404 here rather
        // than a fallthrough to the dev server's own file serving.
        if (rel.split('/').includes('..') || skipped(rel)) { res.statusCode = 404; return res.end() }
        const full = join(ASSETS_DIR, rel)
        if (!statSync(full, { throwIfNoEntry: false })?.isFile()) { res.statusCode = 404; return res.end() }
        res.setHeader('Content-Type', CONTENT_TYPES[extname(rel)] ?? 'application/octet-stream')
        res.end(readFileSync(full))
      })
    },
  }
}
