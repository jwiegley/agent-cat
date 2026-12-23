# ext-pi

This extension runs the Haskell executable and serves its questions through Pi.
It keeps step details in memory for `/wf-view`. Ordinary workflows record only
the final report. Scripts submit their live prompts in the current conversation
and do not duplicate the replies in a report. Run `direnv exec . ext-pi/ci/check.sh` after a change.
It checks the extension types and the routed consultation retry behavior.
