# dsl

This library is pure and imports neither `engine` nor `workflow`. The Lean model
contains the definitions and equations realized here. A change to
`Agentic.Answer` changes what the bytes of a reply mean, so
`bisim/ci/tier0.sh` must pass after it.
