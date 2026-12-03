#!/usr/bin/env bash
# Type-check the extension against the installed Pi, and run its tests. The
# types come from the Pi package that PI_PACKAGE_DIR names, which Pi sets in
# its own environment.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PI_PACKAGE_DIR:?set PI_PACKAGE_DIR to the pi-coding-agent package of the installed Pi}"
mkdir -p node_modules/@earendil-works node_modules/@types
ln -sfn "$PI_PACKAGE_DIR" node_modules/@earendil-works/pi-coding-agent
ln -sfn "$PI_PACKAGE_DIR/node_modules/@earendil-works/pi-tui" node_modules/@earendil-works/pi-tui
ln -sfn "$PI_PACKAGE_DIR/node_modules/@types/node" node_modules/@types/node
tsc -p .
node --test test/*.test.ts
