# The reduction of agent-cat to a Pi workflow engine

This record states where the reduction of December 2026 started, what it kept,
what it deleted, and the order of the work. `doc/design.md` states the
architecture that resulted.

## 1. Baseline

The counts below are lines in tracked files at commit `0ba2246`.

| Part | Lines |
|---|---|
| Haskell, all directories | 115,292 |
| Haskell in `manager` | 35,039 |
| Haskell in `cli` | 23,146 |
| Haskell in `runtime` | 17,764 |
| Haskell in `tui` | 17,742 |
| Haskell in `dsl` | 8,942 |
| Haskell in `engine` | 5,147 |
| Haskell in `bisim` | 3,341 |
| Haskell in `workflow`, `plan`, `cost`, `test`, `doc` | 4,171 |
| TypeScript and JavaScript in `ext-pi` | 23,322 |
| Python probes and checkers | 35,537 |
| C | 781 |
| Lean in `model` | 16,146 |
| Lean in `bisim` | 2,467 |
| Frozen corpus entries | 205 |
| Tracked files | 1,340 |

## 2. Salvage and deletion

Four pieces of the earlier code fit this design and are carried over in reduced
form. They are the trusted base of `dsl/src/Agentic/Text.hs`, the layout rule of
the prompt quoter in `dsl/src/Agentic/WF.hs`, the exit table of
`runtime/src/Agentic/Shell.hs`, and the prompts of the `Hello` and `Harden`
examples. The pattern for an in-process agent session follows the Pi software
development kit.

Everything else on the execution side is deleted. The deleted parts are the
`manager`, `tui`, `cli`, `runtime`, `plan`, and `cost` directories, the engines
under `engine` for the Agent Client Protocol, for Agent Deck, for direct
provider calls, and for decision models, the data broker, the builder and the
indexed block grammar of `dsl`, the `bisim/haskell` generators, the
`bisim/manager` lane, the Python probes and fixtures under `test`, every file of
the earlier `ext-pi`, and the documents that describe those parts. The Lean
files under `model/Agentic/Manager` stay as mathematics without a realization.

## 3. Plan

The work proceeds in this order, and each step is one or more commits.

1. Record this design.
2. Delete the earlier execution side, its tests, its gates, and its documents.
3. Add the library, the engine, the executable, the Cabal file, and the flake.
4. Reduce the corpus and the Lean package of `bisim` to the slice, and add the
   conformance test and the engine test.
5. Add the Pi extension with its type check and its test.
6. Add the workflows, and run the showcase workflow in Pi from start to finish.
7. Reword the Lean comments that name deleted transports, and rebuild the model.
8. Rewrite the README, the `AGENTS.md` files, the guide, and the manual, and
   report the line counts.

## 4. Result

The counts below are lines in tracked files after the reduction.

| Part | Before | After |
|---|---|---|
| Haskell, all directories | 115,292 | 1,612 |
| Haskell library and engine | | 1,090 |
| Haskell workflows | | 204 |
| Haskell tests | | 318 |
| TypeScript and JavaScript in `ext-pi` | 23,322 | 900 |
| Python probes and checkers | 35,537 | 145 |
| C | 781 | 0 |
| Lean in `model` | 16,146 | 16,137 |
| Lean in `bisim` | 2,467 | 958 |
| Frozen corpus entries | 205 | 58 |

The nine lines that the Lean model lost are comments. They named transports
that no longer exist, and no definition or theorem statement changed.
