#!/usr/bin/env bash
# Kjører regresjonsporten (mot fasiten) i et annet arbeidstre: kopierer portens filer fra denne grenen inn, kjører
# Chromium med 1 arbeider gjennom testlåsen, og fjerner filene som ble lagt til.
# Bruk: bash <editor-tre>/web/e2e-regresjon/kjor.sh <tre> [utdata-mappe]   (ML_REG_PORT = egen port, standard 5183)
set -u
GATE=$(cd "$(dirname "$0")/../.." && pwd)
T=$(cd "${1:?Bruk: kjor.sh <tre> [utdata]}" && pwd)
OUT=${2:-$T/web/test-results/regresjon-kjor}
SPLOCK="C:/Users/Kristen/AppData/Local/Temp/claude/be27149fa2d15221/f2de037c-5cfc-461f-951c-e4a150397f35/scratchpad/plan/testlas.sh"
LOCK=${REG_LOCK:-$([ -f "$SPLOCK" ] && echo "bash $SPLOCK" || echo "")}
mkdir -p "$OUT"; added=""
if [ "$T" != "$GATE" ]; then
  for src in $(cd "$GATE" && find web/e2e-regresjon web/src/test/regresjon -type f); do
    [ -e "$T/$src" ] || added="$added $src"
    mkdir -p "$(dirname "$T/$src")"; cp "$GATE/$src" "$T/$src"
  done
fi
trap 'for f in $added; do rm -f "$T/$f"; done' EXIT
(cd "$T/web" && REG_HASH_OUT="$OUT/hashes.json" ML_REG_PORT=${ML_REG_PORT:-5183} $LOCK npx playwright test -c e2e-regresjon/regresjon.config.ts \
  --project=chromium -g "tegnes likt som i fasiten" --workers=1 --output="$OUT/pw" > "$OUT/kjor.log" 2>&1)
rc=$?
grep -E "REG |INKOMPATIBELT|IKKE KJØRT|avvik mot fasiten|passed|failed" "$OUT/kjor.log" | cut -c1-200
echo "[kjor] $(git -C "$T" rev-parse --short HEAD): exit $rc (logg $OUT/kjor.log)"
exit $rc
