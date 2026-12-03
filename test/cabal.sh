#!/usr/bin/env bash
set -euo pipefail

# The project environment may set CABAL_BUILDDIR. Without it, the build
# products and the isolated Cabal store go to dist-newstyle in this checkout.
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
: "${CABAL_BUILDDIR:=$root/dist-newstyle}"
cd "$root"
# Every build is offline and uses its own store, so an empty configuration
# stands in for a user configuration that this machine does not have.
if [[ ! -f ${CABAL_CONFIG:-$HOME/.config/cabal/config} ]]; then
  mkdir -p "$CABAL_BUILDDIR"
  : > "$CABAL_BUILDDIR/cabal.config"
  export CABAL_CONFIG="$CABAL_BUILDDIR/cabal.config"
fi
exec cabal --store-dir="$CABAL_BUILDDIR/cabal-store" --active-repositories=:none \
  "$1" --offline --builddir="$CABAL_BUILDDIR" "${@:2}"
