# Vendored foliate-js

Source: https://github.com/johnfactotum/foliate-js (MIT, see `LICENSE`)
Commit: 78914aef4466eb960965702401634c2cb348e9b1 (2026-05-01)

Copied unmodified, except:

- `mobi.js`, `comic-book.js` and `tts.js` are replaced by stubs: those formats and features are out of scope.
- `pdf.js` is vendored with `vendor/pdfjs` (pdf.js 5.5.207; the source maps are not vendored, and
  `pdf.worker.mjs` is the `pdfjs-dist` minified build of the same version, about half the size).
  Both pdf.js files start with guarded polyfills for the very new intrinsics pdf.js uses
  (`Uint8Array` hex/base64, `Promise.try`, `Map.getOrInsert*`): Node 24 in CI lacks them and
  failed inside pdf.js without them; older WebViews get the same protection.
  Its `pdfjsPath` returns `/pdfjs/...` instead of a URL relative to the module: a bundler cannot
  discover the worker, cmaps and fonts from the module, so an app's `pdfjsAssets()` plugin
  (`src/vite-pdfjs.mjs`) copies them into the build and serves them in dev.
  `vendor/pdfjs/wasm` holds the JPEG 2000 and JBIG2 decoders from `pdfjs-dist` 5.5.207 (`wasmUrl`);
  its colour-profile module (`qcms_bg.wasm`) is not vendored.
  Contents entries and links that lead nowhere resolve to nothing instead of failing the book; a page is drawn
  once per scale, replaces its old text and links when drawn again, and is let go of (`unload`) when it
  leaves the screen; pages show one at a time (`spread: 'none'`).
  `book.thumbnails` draws any page as a small picture (reader-core 0.7.0).
- `fixed-layout.js` (the pre-paginated renderer PDF needs): calls the sections' `unload`, as `paginator.js`
  does; a page turn overtaken by the next one is not shown; a page wider than the window scrolls from its
  left edge; on any other page a finger's sideways move is left to `BookView`'s swipe (`touch-action`).
- `reader.js`, `reader.html`, `opds.js`, `dict.js`, `ui/menu.js`, tests and build files are not vendored.
- `paginator.js`: `expand()` skips a measurement of zero pages, which stalled giant sections (reader-core 0.3.1);
  a section that is still loading is left alone by a resize, a change of the system theme and `destroy()`,
  which failed on its missing document; a turn past either end of a scrolled book, or a swipe past the
  end of a paginated one, goes nowhere, instead of failing (the turn blocked every later one; reader-core 0.5.5);
  a tap that turned the page no longer snaps it too, which opened the next section a second time at the end
  of one, and a turn that fails or is overtaken by another one ends, instead of blocking every later one
  (reader-core 0.5.7); the overlayer is sized both ways when the flow changes, so its lines aren't cut off
  (reader-core 0.6.0).
- `fb2.js`: a section longer than `SECTION_LIMIT` is cut into parts, so the paginator lays out less at a time.
  A book with a cut section tags its CFIs (`[fb2-parts-<limit>]` on the spine step), and `book.resolveCFI` /
  `book.upgradeCFI` move an untagged CFI, saved before the cut, onto the part that holds its place.
  `makeFB2` takes `{ sectionLimit }` for tests.
- `epubcfi.js`: `toString` is exported (`fb2.js` builds CFIs with it).

To update, copy the same files from a newer upstream commit, carry the changes above over, and update the commit above, and the `foliate-js`
field in reader-core's `package.json` (apps show it in `--version`).
