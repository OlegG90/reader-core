# reader-core

The reading part shared by [Simple Reader](https://github.com/OlegG90/simple-reader) and Book Reader:

- **`BookView`** (`src/book-view.ts`, laid out by `src/book-view.css`): shows a book with [foliate-js](https://github.com/johnfactotum/foliate-js) — an EPUB, FB2 or PDF file, or a book object an app builds itself (Simple Reader's Markdown). Paginated or scrolled (a fixed-layout book — a PDF, `BookView.fixedLayout` — is neither: it is paginated by page, scaled with `BookView.setZoom` (an enlarged page scrolls with the wheel and the line keys before it turns), and its page positions are fake CFIs of the page index), page numbers under the columns, footnotes in a pop-up, mouse wheel, clicks on the page edges and touch (taps on the sides turn pages, the middle shows the app's menu).
- **Appearance** (`appearance.ts`): themes, fonts, sizes, line spacing and length, and the CSS that applies them to the book. Line spacing and hyphenation also reach text a book keeps in `<div>`s instead of `<p>`s (from 0.5.6).
- **Layout** (`layout.ts`, `pages.ts`): columns and page labels; **touch** (`touch.ts`): taps and tap zones; **dom** (`dom.ts`): small DOM helpers.
- **foliate-js**, vendored and slimmed (see `src/vendor/foliate-js/README.md`), importable as `reader-core/foliate-js/<file>.js`; its upstream commit is the `foliate-js` field in `package.json`.

What differs per app stays in the app: key bindings, settings panels, the library, Markdown, the Tauri backend.

## Use

The package is TypeScript source, compiled by the app's own Vite / tsc (`moduleResolution: "bundler"`). Apps depend on a tag:

```json
"dependencies": { "reader-core": "git+https://github.com/OlegG90/reader-core.git#v0.7.1" }
```

An app also needs:

- `.npmrc` with `allow-git=root`: npm 12 refuses git dependencies unless allowed;
- `"allowJs": true, "maxNodeModuleJsDepth": 3` in `tsconfig.json`, so the foliate-js imports get the types tsc infers from its JavaScript;
- the stylesheet, and the colours it uses (`--muted`, `--panel`, `--line`, `--shadow`; see `book-view.css`);
- for PDF books, the `pdfjsAssets()` Vite plugin from `reader-core/vite-pdfjs` in
  `vite.config`, plus `'self'` in `connect-src` and `worker-src 'self' blob:` in the CSP:
  pdf.js fetches its worker, layer CSS, cmaps, fonts and image decoders from `/pdfjs/`, which the plugin
  copies into the build (see `src/vendor/foliate-js/README.md`).

```ts
import { BookView, bookCss, type Relocation } from 'reader-core'
import 'reader-core/book-view.css'
import { createTOCView } from 'reader-core/foliate-js/ui/tree.js'
```

FB2 sections longer than 80k characters are cut into parts (from 0.4.0), so a book that is one long chapter
opens fast. In such a book the CFIs are tagged (`/6/N[fb2-parts-80000]!…`); a CFI saved before, without the
tag, still resolves (`view.goTo`), and `book.upgradeCFI(cfi)` rewrites it, so an app can move the CFIs it stores
(bookmarks, positions) once. A reader-core older than 0.4.0 reads a tagged CFI as the wrong section, so bump
every app that shares positions together.

`bookView.setSwipe(false)` (from 0.4.1) stops sideways swipes from turning pages, for an app that lets the
reader turn them off; taps, keys and the wheel still turn pages.

`BookView.open(…, { …, pageNumbers: false }, …)` (from 0.5.3) leaves out the page numbers under the columns,
which count pages within the chapter; `bookView.chapterPage` still tells the page.

Selecting and underlining text (from 0.6.0), for an app that lets the reader note something at a place in a
reflowable book (EPUB, FB2; a fixed-layout one has neither). All of it is optional, and an app that uses none
of it works as before:

- the event `select(selection | null)` tells what the reader selected, once the selection rests: its CFI, the
  text and the text around it, whether it is in one paragraph, and its place in the window (around all of it, when it runs over
  to another column).
  `bookView.clearSelection()` lets go of it;
- `bookView.setMarks([{ id, cfi, text }])` underlines places, each within a paragraph, in the colour `--book-view-mark`. The text itself
  isn't changed, so every CFI stays right. A mark whose `text` isn't at its place isn't drawn, and the event
  `marksMissing(ids)` tells of it when its chapter is shown, and at each `setMarks` while it is on screen;
- the event `mark(id, rect)` comes when one is clicked or tapped, instead of a page turn.

`bookView.thumbnails` (from 0.7.0) is for an app that shows the pages of a PDF beside the book; it is null in any
other book. `thumbnails.count` tells how many pages there are, and `thumbnails.draw(index, width, signal?)` draws
one (counted from 0) as a canvas `width` CSS pixels wide, in the page's own colours, without turning to it. Each call
draws anew, so the app keeps the canvases it shows and draws only those it needs. Aborting the signal stops a drawing,
which then fails with the signal's reason.
The book may have such a strip beside it: from 0.7.1 the page edges to click or tap are those of the book, not of the window.
`bookView.view.goTo(index)` opens a page, and the event `relocate` tells the one on screen (`section.current`).

A change to what the apps use is a new tag, then a bump in each app.

## Develop

```
npm install
npm test        # vitest (jsdom), including FB2 parsing on the samples
npm run check   # tsc
npm run clean   # removes the test caches and packed archives
```

The rules and the workflow for changes are in [AGENTS.md](AGENTS.md).

To try a change in an app before tagging: `npm install ../reader-core` in the app (then put the tag back).

## License

MIT. foliate-js is MIT too (`src/vendor/foliate-js/LICENSE`).
