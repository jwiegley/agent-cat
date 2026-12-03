#!/usr/bin/env bash
# Tier 1: recompute every frozen reply with the Lean oracle. The corpus must
# not change, because a difference is a change to the specification. The
# generator is a prebuilt binary, and this script never builds it.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/bisim"
GEN="${GEN:-.lake/build/bin/corpus-gen}"
[ -x "$GEN" ] || { echo "bisim/ci/tier1: generator not found, and a skipped tier is not a passed tier: $GEN" >&2; exit 1; }
"$GEN"
git diff --exit-code --stat -- corpus
