# dsl

This library is pure and imports neither `engine` nor `workflow`. The Lean model
contains the definitions and equations realized here. A change to
`Agentic.Answer` changes what the bytes of a reply mean. Compare any proposed
semantics change with the model and the frozen cases under `bisim/corpus/`.
