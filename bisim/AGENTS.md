# Conformance maintenance

This directory is test-only, and no other component depends on it. Never make
the oracle closure import the expensive flagship module. Keep `corpus/`
identical byte for byte unless the user changes the specification explicitly.
An entry that stays in the corpus has a workflow in `test/Conformance.hs`, or it
is a string entry. After a change, run `bisim/ci/tier0.sh`. After a change to
the Lean side, build the package and run `bisim/ci/tier1.sh`.
