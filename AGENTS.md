# Working on reader-core

Instructions for coding agents (and people) changing this repository. `CLAUDE.md` adds what is specific
to Claude Code.

## The project

reader-core ([github.com/OlegG90/reader-core](https://github.com/OlegG90/reader-core), public, MIT) is the
reading part shared by Simple Reader and Book Reader: it shows a book (EPUB, FB2, PDF, or a book object the
app builds) and gives the app its themes, page layout and touch. What it does and how an app uses it is in
[README.md](README.md), which is the source of truth for behaviour.

| Path | What |
|---|---|
| `src/index.ts` | What an app may import; with the `exports` of `package.json`, the public interface |
| `src/book-view.ts`, `book-view.css` | `BookView`: shows a book, turns pages, footnotes |
| `src/appearance.ts` | Themes, fonts, sizes and the CSS that applies them |
| `src/layout.ts`, `pages.ts`, `touch.ts`, `dom.ts` | Columns, page labels, taps and swipes, small DOM helpers |
| `src/marks.ts` | What a selection holds, and whether a mark's text is at its place |
| `src/text-divs.ts` | Finds the divs a book uses as paragraphs |
| `src/vite-pdfjs.mjs` | The Vite plugin that puts pdf.js's files into an app's build |
| `src/vendor/foliate-js` | foliate-js and pdf.js, vendored; its `README.md` lists every change to them |
| `samples` | Books the tests read |
| `scripts/clean.mjs` | `npm run clean` |
| `perf-probe` | Opens big FB2 books in headless Chrome and times it; its `README.md` says how |
| `.github/workflows` | `test.yml` (types, tests, clean), `audit.yml` (known vulnerabilities) |

## Rules

- **English** for everything in the repository: code, comments, docs, commit messages, PRs.
- **The repository is public.** No personal books, paths, host names or e-mail addresses in code, tests, docs
  or PRs. A new sample must be free to publish.
- **Only the reading part.** Key bindings, settings panels, the library, Markdown and the Tauri backend stay
  in the apps. What one app needs and the other doesn't is an option whose default keeps the other as it was.
- **Saved reading positions are the readers' data.** An app stores CFIs, so one saved by an earlier version
  must still lead to its place. A change in how a book is split needs a way to move the old ones, as
  `book.upgradeCFI` does.
- **The README changes with the code,** in the same branch, with the version an addition is from.
- **Vendored code** is changed only when it can't be done from outside, and every change is listed in
  `src/vendor/foliate-js/README.md`. `npm audit` and Dependabot don't see it, so check pdf.js and foliate-js
  for advisories when updating them. A new foliate-js commit also goes into the `foliate-js` field of
  `package.json`.
- **The package ships as source:** the app's Vite and tsc compile it. `src/vite-pdfjs.mjs` stays JavaScript,
  because Node loads it before anything can strip types.
- **Write like the surrounding code:** its naming, its comment density and its style. **No formatters.** Keep
  each file's line endings.
- Delete or overwrite files, branches, tags or data only after the maintainer confirms. A task's own branch
  goes after its merge without asking.

## Workflow

Every change goes through a branch and a pull request; nothing is committed to `main` directly.

0. **Record first, then do.** The task has a ticket on the board before the first edit: `todo`, with a
   description and acceptance criteria. Set it to `progress` before starting. No ticket, no work; a small
   fix needs one line. Work found on the way gets a ticket of its own.
1. **Requirements.** Work out what is asked for, what it changes for the reader in each app, and what is
   unclear. Compare it with the README and with what the code already does. Ask before writing code.
2. **Sync:** `git fetch`, switch to `main`, `git pull --ff-only`. If the checkout has uncommitted changes,
   stop and ask; never stash or discard them silently.
3. **Branch** from the updated `main`: `feat/…`, `fix/…`, `docs/…`, `ci/…`, `chore/…`.
4. **Implement** on that branch, with tests where logic changes (vitest, next to the module).
5. **Review** the branch diff for bugs, and fix what the review confirms.
6. **Simplify:** a quality pass over the diff, with no change in behaviour.
7. **Pull request** against `main`, never against another branch. Say what changed and why, how it was
   verified (tests, and in which app it was tried) and what wasn't, and what it means for an app: what is
   new in the interface, what is breaking, and what happens to saved positions (or "nothing"). The checks
   must be green; a red one is fixed, not bypassed.
8. **Merging is the maintainer's call.** Before anything that depends on a merge (a tag, deleting a branch),
   check that `gh pr view <n> --json state` says `MERGED` and that the change is in `main`. After the merge,
   sync `main`, delete the branch and set the ticket to `done`.

Pull requests of Dependabot need no ticket unless they need changes in the code.

## Board

The tickets are in the maintainer's Obsidian vault, in Ukrainian:
`40 Проєкти/ArchResearch/reader-core/Board`. Without access to the vault, say in the pull request which
ticket it needs.

## Building and testing

```
npm install
npm run check   # types
npm test        # vitest in jsdom
npm run clean   # removes the test caches and packed archives
```

- **jsdom has no layout:** every measurement is zero there, so tests can't show how a page looks or turns.
  A change in the paginator, the page layout or touch is also tried in an app, with `npm install
  ../reader-core` there (then put the tag back). How long a big book takes to open is seen with `perf-probe`.

## Versions

- The apps use the package by git tag, `vX.Y.Z`, and stay on theirs until they are moved. A breaking change
  comes with a new minor version (0.x).
- To release, when the maintainer asks: bump the version in `package.json`, `package-lock.json` and the
  example in `README.md` in a pull request, and after its merge tag that commit on `main`. A change to files
  the apps don't use needs no tag.
- Then each app is moved to the tag in a pull request of its own. Apps that share reading positions move
  together when the way positions are written changes.
