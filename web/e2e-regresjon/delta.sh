#!/usr/bin/env bash
# Regresjonsporten som DELTA (teststrategi for sprinten): tegner alle malene i grunnlaget (connecthub) og i treet som
# testes, i samme miljø og rett etter hverandre, og sammenligner hashene direkte. Fasitfilen brukes ikke, så
# forskjeller i miljøet (skjerm/ClearType-innstillinger, maskin) kan ikke gi falske avvik så lenge de to kjøringene
# skjer under samme forhold. Hvert avvik i treet som ikke finnes i grunnlaget, er et NYTT avvik.
#
# Bruk (Git Bash):
#   bash <editor-tre>/web/e2e-regresjon/delta.sh <tre-som-testes> [grunnlag-ref, standard connecthub]
# Miljø:
#   ML_REG_PORT      egen port (standard 5183)
#   REG_BASE_TREE    arbeidstre for grunnlaget (standard F:/ReactProjects/MediaLabReact-regbase; lages ved behov)
#   REG_LOCK         testlåsen (standard: SP/plan/testlas.sh hvis den finnes)
#   REG_DELTA_DIR    utdata (standard <tre>/web/test-results/regresjon-delta)
# Exit: 0 = 0 nye avvik, 1 = nye avvik (listet), 2 = porten kjørte ikke ferdig.
set -u
GATE=$(cd "$(dirname "$0")/../.." && pwd)
T=$(cd "${1:?Bruk: delta.sh <tre-som-testes> [grunnlag-ref]}" && pwd)
REF=${2:-connecthub}
BASE=${REG_BASE_TREE:-F:/ReactProjects/MediaLabReact-regbase}
PORT=${ML_REG_PORT:-5183}
OUT=${REG_DELTA_DIR:-$T/web/test-results/regresjon-delta}
SPLOCK="C:/Users/Kristen/AppData/Local/Temp/claude/be27149fa2d15221/f2de037c-5cfc-461f-951c-e4a150397f35/scratchpad/plan/testlas.sh"
LOCK=${REG_LOCK:-$([ -f "$SPLOCK" ] && echo "bash $SPLOCK" || echo "")}
mkdir -p "$OUT"
log() { echo "[delta] $*"; }

# 1. grunnlaget: eget arbeidstre på REF (detached), avhengigheter bare når låsefilene er endret
SHA=$(git -C "$GATE" rev-parse --verify "$REF^{commit}") || { log "ukjent ref $REF"; exit 2; }
if [ ! -d "$BASE" ]; then git -C "$GATE" worktree add -q --detach "$BASE" "$SHA" || exit 2
else git -C "$BASE" checkout -q --detach "$SHA" || exit 2; fi
for d in web media-lab; do
  if [ ! -d "$BASE/$d/node_modules" ] || ! cmp -s "$BASE/$d/package-lock.json" "$BASE/$d/node_modules/.delta-lock"; then
    log "npm ci i grunnlaget ($d)"; (cd "$BASE/$d" && npm ci --no-audit --no-fund > "$OUT/npmci-$d.log" 2>&1) || { log "npm ci feilet ($d), se $OUT/npmci-$d.log"; exit 2; }
    cp "$BASE/$d/package-lock.json" "$BASE/$d/node_modules/.delta-lock"
  fi
done
[ -d "$BASE/media-lab/node_modules/.ch-vendor" ] || (cd "$BASE/media-lab" && node build/vendor.js > "$OUT/vendor.log" 2>&1) || { log "vendor.js feilet"; exit 2; }

# 2. portens filer (fra denne grenen) inn i et tre; det som ble lagt til, fjernes etterpå
FILES="web/e2e-regresjon web/src/test/regresjon"
put() { # tre -> skriver liste over kopierte stier
  local tree=$1 added=""
  for f in $FILES; do
    if [ "$(cd "$tree" && pwd)" != "$GATE" ]; then
      for src in $(cd "$GATE" && find $f -type f); do
        if [ ! -e "$tree/$src" ]; then added="$added $src"; fi
        mkdir -p "$(dirname "$tree/$src")"; cp "$GATE/$src" "$tree/$src"
      done
    fi
  done
  echo "$added"
}
run() { # tre navn
  local tree=$1 name=$2
  rm -f "$OUT/$name.json"
  log "tegner $name ($(git -C "$tree" rev-parse --short HEAD), port $PORT)"
  (cd "$tree/web" && REG_HASH_OUT="$OUT/$name.json" ML_REG_PORT=$PORT $LOCK npx playwright test -c e2e-regresjon/regresjon.config.ts \
    --project=chromium -g "tegnes likt som i fasiten" --workers=1 --output="$OUT/pw-$name" > "$OUT/$name.log" 2>&1)
  [ -s "$OUT/$name.json" ] || { log "porten kjørte ikke ferdig i $name, se $OUT/$name.log"; return 2; }
}
ADDED_T=$(put "$T"); ADDED_B=$(put "$BASE")
cleanup() { for f in $ADDED_T; do rm -f "$T/$f"; done; }
trap cleanup EXIT
run "$BASE" grunnlag || exit 2
run "$T" tre || exit 2
# kontroll: grunnlaget tegnet på nytt etter treet må være likt første grunnlagstegning (ellers endret miljøet seg underveis)
run "$BASE" grunnlag2 || exit 2
if ! cmp -s "$OUT/grunnlag.json" "$OUT/grunnlag2.json"; then
  log "MILJØET ENDRET SEG UNDER KJØRINGEN: grunnlaget tegnet to ganger gir ulike hasher. Resultatet er ugyldig; kjør på nytt."
  node "$GATE/web/e2e-regresjon/delta.mjs" "$OUT/grunnlag.json" "$OUT/grunnlag2.json" "$OUT/miljo-endring.txt" > /dev/null
  exit 2
fi
node "$GATE/web/e2e-regresjon/delta.mjs" "$OUT/grunnlag.json" "$OUT/tre.json" "$OUT/delta.txt"
rc=$?
log "grunnlag $REF $(git -C "$BASE" rev-parse --short HEAD), tre $(git -C "$T" rev-parse --short HEAD): exit $rc (rapport $OUT/delta.txt)"
exit $rc
