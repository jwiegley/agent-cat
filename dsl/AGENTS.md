# dsl

This library is pure and imports neither `engine` nor `workflow`. A port names
the Lean definition it realizes in its comment. An operation with a semantic
claim states its equation there. `Agentic.Answer` changes what the bytes of a
reply mean. Compare a proposed semantics change with the model and the frozen
cases under `bisim/corpus/`.

From the repository root, run
`direnv exec . runghc -Wall -Werror -idsl/src dsl/ci/Authoring.hs` to check the
authoring equations on pure inputs without starting a host.
