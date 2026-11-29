#!/usr/bin/env bash
# Upgrade rehearsal: does an install made by an older Brewlab survive an update to this checkout?
#
#   scripts/upgrade-test.sh [old-ref]      (default: the latest v* tag; needs Docker)
#   OLD_IMAGE=ghcr.io/cmerkle/brewlab:0.8.1 scripts/upgrade-test.sh
#                                           (start from the published image instead of building old-ref)
#
# Builds <old-ref> and the working tree as images, starts the old one on a fresh volume with the
# demo data (fictional) plus changed settings, an uploaded bag photo and a backup, then starts the new
# one on the same volume and checks: it comes up healthy and still set up; no row counts drop; the
# same recipes/bags/gear/brews are there; brew → recipe/water links, recipe → water links and bag
# ratings are unchanged; the settings are kept; the photo is still on its bag and serves the same
# bytes; everything is the admin's (user 1) with sign-in still off; the old backup is listed and
# downloads as SQLite; the startup log has no errors. Then: an export from the new version restores
# into a second, empty instance with the same rows; and rollback — the pre-upgrade snapshot put back
# and the old version started on it — comes back with exactly the old rows.
# Run it before tagging a release. Leaves nothing behind.
set -euo pipefail
cd "$(dirname "$0")/.."

OLD_REF="${1:-$(git describe --tags --abbrev=0 --match 'v*' 2>/dev/null || true)}"
[ -n "$OLD_REF" ] || { echo "No v* tag yet — pass a ref: scripts/upgrade-test.sh <commit|tag>"; exit 2; }
PORT="${UPGRADE_TEST_PORT:-3199}"
NAME=brewlab-upgrade-test
VOL=brewlab-upgrade-test-data
NAME2=brewlab-upgrade-restore
VOL2=brewlab-upgrade-restore-data
PORT2="${UPGRADE_TEST_PORT2:-3198}"
BASE="http://127.0.0.1:$PORT"
TMP="$(mktemp -d)"

cleanup() {
  docker rm -f "$NAME" "$NAME2" >/dev/null 2>&1 || true
  docker volume rm "$VOL" "$VOL2" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT
cleanup; TMP="$(mktemp -d)"

wait_healthy() {
  for _ in $(seq 1 60); do curl -fs "$BASE/api/health" >/dev/null 2>&1 && return 0; sleep 1; done
  echo "✗ $1 didn't come up"; docker logs "$NAME" | tail -30; exit 1
}
run() { docker run -d --name "$NAME" -e DISABLE_CRON=1 -v "$VOL:/data" -p "127.0.0.1:$PORT:7642" "$1" >/dev/null; }
# Read a JSON response with a small JS expression over `j` (a test helper, not app code).
js() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const out=new Function("j","return ("+process.argv[1]+")")(j);console.log(typeof out==="string"?out:JSON.stringify(out))})' "$1"; }
details() { # links, ratings, settings and the photo: what a count can't show
  curl -fs "$BASE/api/brews" | js 'j.map(b=>`brew ${b.id} recipe=${b.recipeId} water=${b.waterId}`).sort().join("\n")'
  curl -fs "$BASE/api/recipes" | js 'j.map(r=>`recipe ${r.id} water=${r.waterId}`).sort().join("\n")'
  curl -fs "$BASE/api/inventory" | js 'j.map(b=>`bag ${b.id} rating=${b.rating} photo=${b.photo}`).sort().join("\n")'
  curl -fs "$BASE/api/setup" | js '"settings "+JSON.stringify({t:j.settings.tempUnit,r:j.settings.defaultRatio,k:j.settings.backupKeep,d:j.settings.doseNudge.enabled})'
}
snapshot() { # counts + names, sorted, so the two can be diffed
  curl -fs "$BASE/api/health" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s).counts;for(const k of Object.keys(c).sort())console.log(`count ${k} ${c[k]}`)})'
  for what in recipes inventory gear brews; do
    curl -fs "$BASE/api/$what" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const a=Array.isArray(j)?j:(j.items??j.rows??Object.values(j).find(Array.isArray)??[]);for(const r of a)console.log(`'"$what"' ${r.id} ${r.name??r.coffeeName??r.recipeName??""}`)})' | sort
  done
}

if [ -n "${OLD_IMAGE:-}" ]; then
  echo "Old version: the published image $OLD_IMAGE"
  docker pull -q "$OLD_IMAGE" >/dev/null
  docker tag "$OLD_IMAGE" brewlab:upgrade-old
  OLD_REF="$OLD_IMAGE"
else
  echo "Building $OLD_REF …"
  mkdir "$TMP/old" && git archive --format=tar "$OLD_REF" | tar -x -C "$TMP/old"
  docker build -q -t brewlab:upgrade-old "$TMP/old" >/dev/null
fi
echo "Building the working tree …"
docker build -q -t brewlab:upgrade-new . >/dev/null

echo "Old version: demo data"
run brewlab:upgrade-old; wait_healthy "$OLD_REF"
curl -fs -XPOST "$BASE/api/setup/demo" >/dev/null
curl -fs -XPOST "$BASE/api/setup/complete" >/dev/null
# Settings, an uploaded photo on a bag, then a backup (the pre-upgrade snapshot used for rollback).
curl -fs -XPUT "$BASE/api/settings" -H 'content-type: application/json' -d '{"tempUnit":"F","defaultRatio":15,"backupKeep":5}' >/dev/null
printf '\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02\x00\x01T\xa2O]\x00\x00\x00\x00IEND\xaeB`\x82' > "$TMP/photo.png"
PHOTO=$(curl -fs -F "photo=@$TMP/photo.png;type=image/png" "$BASE/api/import/photo?read=0" | js 'j.photo')
BAG=$(curl -fs "$BASE/api/inventory" | js 'j[0].id')
curl -fs -XPUT "$BASE/api/inventory/$BAG" -H 'content-type: application/json' -d "{\"photo\":\"$PHOTO\"}" >/dev/null
SNAP=$(curl -fs -XPOST "$BASE/api/backups" | js 'j.name')
snapshot > "$TMP/before.txt"
details > "$TMP/before-details.txt"
docker rm -f "$NAME" >/dev/null

echo "New version: same volume"
run brewlab:upgrade-new; wait_healthy "working tree"
snapshot > "$TMP/after.txt"
details > "$TMP/after-details.txt"
docker logs "$NAME" > "$TMP/log.txt" 2>&1

fail=0
ok() { echo "✓ $1"; }
bad() { echo "✗ $1"; fail=1; }
onboarded=$(curl -fs "$BASE/api/setup" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).onboarded))')
[ "$onboarded" = "true" ] && ok "still set up (no first-run screen)" || bad "first-run setup shows again"
dropped=$(join <(grep '^count' "$TMP/before.txt" | awk '{print $2, $3}' | sort) <(grep '^count' "$TMP/after.txt" | awk '{print $2, $3}' | sort) | awk '$3 < $2')
[ -z "$dropped" ] && ok "no counts dropped ($(grep -c '^count' "$TMP/after.txt") tables)" || bad "counts dropped: $dropped"
missing=$(comm -23 <(grep -v '^count' "$TMP/before.txt") <(grep -v '^count' "$TMP/after.txt") || true)
[ -z "$missing" ] && ok "every recipe, bag, gear item and brew is still there ($(grep -vc '^count' "$TMP/before.txt") rows)" || bad "missing or renamed after the upgrade:
$missing"
changed=$(diff "$TMP/before-details.txt" "$TMP/after-details.txt" || true)
[ -z "$changed" ] && ok "links, bag ratings, settings and the photo reference are unchanged ($(wc -l < "$TMP/after-details.txt") lines)" || bad "changed after the upgrade:
$changed"
if curl -fs "$BASE$PHOTO" -o "$TMP/photo-after.png" && cmp -s "$TMP/photo.png" "$TMP/photo-after.png"; then ok "the uploaded photo still serves the same bytes"; else bad "the uploaded photo is missing or different ($PHOTO)"; fi
house=$(curl -fs "$BASE/api/auth/me" | js '`signin=${j.signin} user=${j.user?.id} role=${j.user?.role} people=${j.household?.length}`')
[ "$house" = "signin=false user=1 role=admin people=1" ] && ok "household: everything is the admin's (user 1), sign-in still off" || bad "household after the upgrade: $house"
curl -fs "$BASE/api/backups/$SNAP" -o "$TMP/snap.db" || true
if curl -fs "$BASE/api/backups" | grep -q "$SNAP" && [ "$(head -c 15 "$TMP/snap.db" 2>/dev/null)" = "SQLite format 3" ]; then ok "the pre-upgrade backup is listed and downloads as SQLite ($SNAP)"; else bad "the pre-upgrade backup ($SNAP) is missing or unreadable"; fi
errors=$(grep -iE 'error|invalid|SQLITE|exception' "$TMP/log.txt" || true)
[ -z "$errors" ] && ok "startup log is clean" || bad "startup log:
$errors"
# Restore: an export from the new version into a second, empty instance.
curl -fs "$BASE/api/export" -o "$TMP/export.json"
docker run -d --name "$NAME2" -e DISABLE_CRON=1 -v "$VOL2:/data" -p "127.0.0.1:$PORT2:7642" brewlab:upgrade-new >/dev/null
for _ in $(seq 1 60); do curl -fs "http://127.0.0.1:$PORT2/api/health" >/dev/null 2>&1 && break; sleep 1; done
if curl -fs -XPOST "http://127.0.0.1:$PORT2/api/setup/restore" -H 'content-type: application/json' --data-binary "@$TMP/export.json" >/dev/null; then
  (BASE="http://127.0.0.1:$PORT2"; snapshot) | grep -v '^count backups' > "$TMP/restored.txt"
  grep -v '^count backups' "$TMP/after.txt" > "$TMP/after-nb.txt"
  if diff -q "$TMP/after-nb.txt" "$TMP/restored.txt" >/dev/null; then ok "an export restores into an empty instance with the same rows"; else bad "the restored instance differs:
$(diff "$TMP/after-nb.txt" "$TMP/restored.txt" | head -20)"; fi
else bad "restoring the export failed"; fi
docker rm -f "$NAME2" >/dev/null

# Rollback: put the pre-upgrade snapshot back and start the old version on it.
docker rm -f "$NAME" >/dev/null
docker run --rm -v "$VOL:/data" alpine:3.20 sh -c "cp /data/backups/$SNAP /data/brewlab.db && rm -f /data/brewlab.db-wal /data/brewlab.db-shm && chown 1000:1000 /data/brewlab.db" >/dev/null
run brewlab:upgrade-old; wait_healthy "$OLD_REF (rollback)"
snapshot | grep -v '^count backups' > "$TMP/rolled.txt"
grep -v '^count backups' "$TMP/before.txt" > "$TMP/before-nb.txt"
if diff -q "$TMP/before-nb.txt" "$TMP/rolled.txt" >/dev/null; then ok "rollback: the old version runs on the pre-upgrade snapshot with exactly the old rows"; else bad "rollback differs:
$(diff "$TMP/before-nb.txt" "$TMP/rolled.txt" | head -20)"; fi

echo "--- startup log (new version) ---"; cat "$TMP/log.txt"
docker rmi brewlab:upgrade-old brewlab:upgrade-new >/dev/null 2>&1 || true
exit $fail
