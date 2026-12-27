# Opening big FB2 books in a real browser

A development tool, not a part of the package: nothing in `src` imports it, and the apps don't get it.

It opens generated books in headless Chrome and prints how long each stage took. jsdom has no layout, so the
tests can't show a stall there. The one it was made for: a section of thousands of paragraphs took tens of
seconds to open, when a fresh frame was measured before its first layout (`expand()` in
`src/vendor/foliate-js/paginator.js`, which now skips a measurement of zero pages).

It needs Python, Google Chrome and bash (Git Bash on Windows). `CHROME` and `PYTHON` name the programs when they
are somewhere else.

```
python perf-probe/gen-n.py 15000
bash perf-probe/harness/run-one.sh giant-15000.fb2                  # split into parts, as the apps show it
bash perf-probe/harness/run-one.sh giant-15000.fb2 8901 "&whole"    # one section, where the stall was
```

The last lines have `init` (the book is shown) and `settled`, in milliseconds since the page started; `settled`
includes a wait of 3 seconds. **After a change in `expand()`** run the `&whole` one ten times: `init` should be a
few seconds each time, never tens. The stall depends on timing, and a few good runs don't prove that it is gone.

- `gen-n.py <N>`: one section of N paragraphs. `gen.py`: a book of 1 MB with nested sections, and one with big
  images (random bytes, different each time). `gen2.py`: 3 MB of prose, 5000 sections, and one section of 60000
  paragraphs. They write to `fixtures/`, which git ignores, like the logs in `harness/`.
- `harness/stress.sh [batches] [port] [CPU hogs]`: four runs at a time under load, to make a bad timing likelier.
  It takes the whole computer for minutes; it needs `giant-15000.fb2`.
