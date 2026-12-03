# bisim

`bisim` is the boundary where the Haskell library is checked against the Lean
model. It owns the Lean oracle, the corpus generator, and the frozen corpus.

## Layout

`bisim/lean` is the Lake package `agentic-bisim`. It requires the model by a
local path, and it imports only the cheap closure of the model. It builds the
`Conformance` library and the executables `conformance-oracle` and
`corpus-gen`. `bisim/corpus` holds the frozen entries. Each entry is a request
and the reply that the Lean model computed for it.

The corpus has two kinds of entry. A string entry applies one function of the
trusted base to a text. A program entry gives a workflow in the first-order
syntax of the model and a list of worlds, and its reply holds the trace of the
workflow in each world with its two bills.

## The two tiers

`bisim/ci/tier0.sh` needs no Lean. It builds the Haskell workspace and runs
`test/Conformance.hs`, which replays every entry against the library. For a
program entry the test holds the same workflow written in the authoring
surface, and it compares the events, the fresh bill, and the memo bill.

`bisim/ci/tier1.sh` recomputes every reply with the prebuilt generator and
requires that no file of the corpus changes.

```sh
(cd bisim && direnv exec . lake build)
bisim/ci/tier1.sh
```

## Scope

The slice pins the trusted base and the observations of the retained
workflows. It covers sharing, independent draws, both bounded revisions with
their three endings, both panels, and commands. The Lean checker, the static
folds, and the cost algebra have no Haskell counterpart, so the corpus holds no
entry for them.
