#!/usr/bin/env bash
# Type-check against the installed Pi package selected by PI_PACKAGE_DIR.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
: "${PI_PACKAGE_DIR:?set PI_PACKAGE_DIR to the pi-coding-agent package of the installed Pi}"
mkdir -p node_modules/@earendil-works node_modules/@types
ln -sfn "$PI_PACKAGE_DIR" node_modules/@earendil-works/pi-coding-agent
ln -sfn "$PI_PACKAGE_DIR/node_modules/@earendil-works/pi-ai" node_modules/@earendil-works/pi-ai
ln -sfn "$PI_PACKAGE_DIR/node_modules/@earendil-works/pi-tui" node_modules/@earendil-works/pi-tui
ln -sfn "$PI_PACKAGE_DIR/node_modules/@types/node" node_modules/@types/node
tsc -p .
node --experimental-transform-types ci/routing.test.mjs
node --experimental-transform-types ci/live.test.mjs
