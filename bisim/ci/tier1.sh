#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/bisim"
GEN="${GEN:-.lake/build/bin/corpus-gen}"
[ -x "$GEN" ] || { echo "bisim/ci/tier1: generator not found, and a skipped tier is not a passed tier: $GEN" >&2; exit 1; }
"$GEN"
git diff --exit-code --stat -- corpus
