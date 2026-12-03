# Conformance maintenance

This directory holds the Lean oracle, corpus generator, and frozen cases. Never
make the oracle closure import the expensive flagship module. Keep `corpus/`
identical byte for byte unless the user changes the specification explicitly.
After a change to the Lean side, build the package and run `bisim/ci/tier1.sh`.
