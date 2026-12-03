#!/usr/bin/env bash
# Tier 0: replay the frozen corpus against the Haskell library, and run the
# engine test. It needs no Lean, because the corpus is read as committed data.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
test/cabal.sh build all
test/cabal.sh test all
