#!/bin/bash
# Four harnesses at a time under CPU load, which widens the race of the first
# layout. Prints when each run settled. It takes the whole computer for minutes.
# Usage: stress.sh [batches] [base port] [CPU hogs]
cd "$(dirname "$0")/../.."
RUNS="${1:-8}"; BASE="${2:-9000}"; HOGS="${3:-6}"
[ -f perf-probe/fixtures/giant-15000.fb2 ] || { echo "No giant-15000.fb2: python perf-probe/gen-n.py 15000" >&2; exit 1; }
HOG_PIDS=()
stop_hogs() { [ ${#HOG_PIDS[@]} -eq 0 ] || kill "${HOG_PIDS[@]}" 2>/dev/null; HOG_PIDS=(); }
trap stop_hogs EXIT
trap 'exit 1' INT TERM
for i in $(seq 1 "$RUNS"); do
  for _ in $(seq 1 "$HOGS"); do yes > /dev/null & HOG_PIDS+=($!); done
  PIDS=()
  for k in 0 1 2 3; do
    bash perf-probe/harness/run-one.sh giant-15000.fb2 $((BASE + i * 10 + k)) "&whole" > /dev/null 2>&1 &
    PIDS+=($!)
  done
  for p in "${PIDS[@]}"; do wait "$p"; done
  stop_hogs
  for k in 0 1 2 3; do
    S=$(grep -a "settled" "perf-probe/harness/run-$((BASE + i * 10 + k)).log" | tail -n 1 | grep -oE "[0-9]+$")
    echo "batch $i run $k: settled=${S:-never} ms"
  done
done
