#!/bin/bash
# Serves this checkout, opens the harness in headless Chrome, waits for /DONE
# and prints the timings. Fails on an error, or when it takes over 90 seconds.
# Usage: run-one.sh <book in fixtures> [port] [extra query, such as "&whole"]
# CHROME and PYTHON name the programs when they are somewhere else.
set -u
cd "$(dirname "$0")/../.."
BOOK="${1:?book file}"; PORT="${2:-8901}"; EXTRA="${3:-}"; LOG="perf-probe/harness/run-$PORT.log"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
rm -f "$LOG"
[ -f "perf-probe/fixtures/$BOOK" ] || { echo "No perf-probe/fixtures/$BOOK: generate it first" >&2; exit 1; }
# A profile of its own, so that the run never touches the user's Chrome.
PROFILE="$(mktemp -d)"
SERVER=; BROWSER=
stop() {
  kill $BROWSER $SERVER 2>/dev/null
  wait 2>/dev/null
  # Chrome lets go of its files a moment after it ends.
  for _ in 1 2 3 4 5; do rm -rf "$PROFILE" 2>/dev/null && break; sleep 1; done
}
trap stop EXIT
trap 'exit 1' INT TERM
"${PYTHON:-python}" perf-probe/harness/server.py "$PORT" > "$LOG" 2>&1 &
SERVER=$!
sleep 1
"$CHROME" --headless=new --disable-gpu --no-first-run --window-size=1280,800 \
  --user-data-dir="$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")" \
  "http://127.0.0.1:$PORT/perf-probe/harness/harness.html?book=$BOOK$EXTRA" \
  >> "$LOG" 2>&1 &
BROWSER=$!
DONE=1
for _ in $(seq 1 90); do
  grep -q "HPERF. DONE" "$LOG" && { DONE=0; break; }
  sleep 1
done
grep -a "HPERF" "$LOG"
[ "$DONE" = 0 ] || echo "Not done in 90 seconds" >&2
! grep -aq "HPERF. ERROR" "$LOG" || DONE=1
exit "$DONE"
