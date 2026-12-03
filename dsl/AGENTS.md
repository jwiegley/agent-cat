# dsl

This directory is the authoring library, and it is pure. It performs no input
or output and imports nothing from `engine` or `workflow`. Every definition
that ports a Lean definition names it in its comment, and an operation with a
semantic claim states its equation there. A change to `Agentic.Answer` changes
what the bytes of a reply mean, so `bisim/ci/tier0.sh` must pass after it.
