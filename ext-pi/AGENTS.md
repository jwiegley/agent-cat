# ext-pi

This extension runs the Haskell executable and serves its questions through Pi.
It keeps step details in memory for `/wf-view` and records only the final report
in the Pi conversation. Run `direnv exec . ext-pi/ci/check.sh` after a change.
It checks the extension types and the routed consultation retry behavior.
