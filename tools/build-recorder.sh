#!/bin/sh
# Build a local copy of the app with the touch recorder (rec.js) in OUT_DIR,
# then serve it:  tools/build-recorder.sh DIR && cd DIR && python3 -m http.server 8000
# Rec / Stop / Save buttons sit at the top left; Save downloads
# nightbloom-touch-YYYYMMDD-HHMMSS.json (pointer events with coalesced samples,
# plus the brush's state each frame). Rerun after changing main.js.
set -e
SRC=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:?usage: build-recorder.sh OUT_DIR}
mkdir -p "$OUT"; cd "$OUT"
for f in "$SRC"/*; do n=$(basename "$f"); case "$n" in index.html|main.js|tools|CLAUDE.md|README.md|LICENSE) ;; *) ln -sf "$f" "$n";; esac; done
ln -sf "$SRC/tools/rec.js" rec.js
# The build time shows in the recorder bar and goes into each recording,
# to tell a stale tab from a fresh one.
B=$(date +%H:%M:%S)
sed "s|<script src=\"main.js\"></script>|<script>window.__recBuild = '$B';</script>\n<script src=\"rec.js\"></script>\n<script src=\"main.js\"></script>|" "$SRC/index.html" > index.html
# The per-frame hook goes right after the brush decides what to draw. If that
# line changes in main.js, update it here.
python3 - "$SRC/main.js" main.js <<'PY'
import sys
s = open(sys.argv[1]).read()
a = "    p.lastAnchor = held || null;\n"
assert s.count(a) == 1, 'hook point not found: update build-recorder.sh'
s = s.replace(a, a + "    if (window.__brushLog) window.__brushLog(p, { time, still, net, dist, washNow, lastPt, segs });\n")
open(sys.argv[2], 'w').write(s)
PY
grep -q 'rec.js' index.html && grep -q '__brushLog' main.js && echo "built $OUT"
