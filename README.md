# agent-cat

agent-cat runs typed workflows inside the Pi coding agent. A workflow puts
questions to language models, to tools, to commands, and to the operator. It
receives typed answers, and it uses those answers to decide what to ask next.
An author writes a workflow as an ordinary Haskell program. Pi shows every
step of a run with its prompt, its response, and the answer that was read from
the response.

The meaning of a workflow is defined in Lean. The model under `model/` states
what a workflow denotes and proves the laws of the operations. The Haskell
library realizes that meaning directly, and a frozen corpus that the Lean model
computed holds the library to it.

## The parts

| Directory | Content |
|---|---|
| `model/` | The Lean 4 model: the semantic objects, their laws, and the proofs. |
| `bisim/` | The Lean oracle, the corpus generator, and the frozen corpus. |
| `dsl/` | The authoring library: questions, workflows, the trusted base, and prompts. |
| `engine/` | The interpreter of a workflow and the `agent-cat` executable. |
| `workflow/` | The workflows and their catalogue. |
| `ext-pi/` | The Pi extension, which is the only front end. |
| `test/` | The conformance test and the engine test. |
| `doc/` | The design, the guide, the manual, and the research records. |

[`doc/design.md`](doc/design.md) states the architecture.
[`doc/getting-started.md`](doc/getting-started.md) is the guide for a first
run. The Texinfo manual in `doc/agent-cat.texi` is the reference.

## A workflow

A workflow is a `do` block in the `Workflow` monad. A question names a party
and the kind of its answer, and a prompt is a `[prompt|...|]` block whose
`{name}` holes refer to Haskell variables in scope.

```haskell
harden :: Text -> Workflow Text
harden spec = do
  draft <- ask (text author [prompt|
    Draft a patch satisfying:
    {spec}
    Reply with a unified diff only.|])
  result <- revising 2 draft review amend
  case result of
    Settled patch -> do
      ok <- ask (flag (person "owner") [prompt|
        Apply this patch?
        {patch}|])
      when ok $ act (tool "apply") [prompt|
        Apply:
        {patch}|]
      pure patch
    other -> pure (candidate other)
```

A party is a model, a tool, a person, or a command. A model reads the working
tree, a tool may change it, a person answers in a Pi dialogue, and a command is
run by Pi so that a check is an exit status. An answer is text, a verdict, a
flag, a receipt, or a JSON value of a schema. `panel` puts several reviewers the
same kind of question together and multiplies their verdicts. `revising`
reviews a candidate, stops at the first approval, and amends it at most a given
number of times.

## Running a workflow

Start Pi in the project and type `/wf` to choose a workflow. When the Pi
configuration includes agent-cat, no command-line option is needed. For a
standalone checkout, see [Getting started](doc/getting-started.md).

`/wf review` reviews the uncommitted change of the project. Three reviewers
read the diff at the same time, an editor writes one report, a critic checks the
report under a bounded revision, and the operator decides whether the report is
saved. A widget above the editor follows the run, and `/wf-view` opens the
inspector on every step.

## Meaning

The semantic object is the dialogue `Dlg A` of `model/Agentic/Core/Dlg.lean`: an
answer, or a question with a continuation that receives the reply. Its two
observations are the answer in a world and the ordered trace of questions and
replies. The Haskell type `Workflow a` is that object, and `run` and `trace` are
those observations. The engine keeps an answer table that follows the Lean
definition `execRequest`, so a successful run denotes in a single world.

## Building

The Nix development shells are the supported environments. The commands below
run from the root of a checkout.

```sh
direnv exec . test/cabal.sh build all     # the library, the engine, and the tests
bisim/ci/tier0.sh                         # the conformance test and the engine test
(cd model && direnv exec . lake build)    # the Lean model
ext-pi/ci/check.sh                        # the extension
make -C doc check                         # the manual
```

With the flake inputs and package dependencies already present, check the Nix
package with a sandboxed, offline build:

```sh
direnv exec . nix flake check --offline --option sandbox true --option sandbox-fallback false
```

The check builds the engine, runs its catalogue, and checks the installed Pi
extension against the source.
