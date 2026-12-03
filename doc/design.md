# The design of agent-cat

This document states the architecture of agent-cat. agent-cat is a
workflow engine for one front end, the Pi coding agent. A workflow is a typed
Haskell program whose meaning is defined by the Lean model in `model/`. The
engine runs as a subprocess of the Pi extension in `ext-pi/`, and Pi shows every
step, prompt, response, and decision of a run.

The record `doc/research/reduction-plan.md` states what this design replaced,
what was kept from the earlier code, and the order of the work.

## 1. Meaning

The Lean model is the specification, and it is kept. The principal semantic
object is `Dlg A` in `model/Agentic/Core/Dlg.lean`. A dialogue is either an
answer or a question together with a continuation that receives the reply. Its
two observations are `run ω`, the answer in the world `ω`, and `trace ω`, the
ordered list of questions put and replies received. `Dlg` is a lawful monad, and
both observations are monoid and monad morphisms.

The Haskell library realizes this object directly. It does not realize the
`Plan` representation, the first-order `Raw` syntax, or the checker. Those remain
Lean objects with their theorems. The static folds `level`, `size`, `askNodes`,
and the cost algebra therefore have no Haskell counterpart.

| Lean | Haskell |
|---|---|
| `Dlg A` | `Workflow a` |
| `Code`, `El c` | `Code a` |
| `Q c`, `Request c`, `Intent c` | `Question a` |
| `Addressee` | `Party` |
| `QScope`, `Dlg.under` | `Scope`, `under` |
| `Verdict` and its monoid with zero | `Verdict`, `Monoid Verdict` |
| `Ω`, `Dlg.run`, `Dlg.trace` | `World`, `run`, `trace` |
| `Plan.panel`, `Plan.panelText` | `panel`, `panelText` |
| `Plan.revising`, `Plan.revisingOn` | `revising`, `revisingOn` |
| `Exec.Decode`, `Exec.answerSpec`, `Exec.nudge` | `decode`, `answerSpec`, `nudge` |
| `Decider.run`, `Dsl.block` | `decide`, `block` |
| `execRequest` and its answer table | the memo table of `Agentic.Engine` |

`Workflow a` has three constructors.

```haskell
data Workflow a where
  Done :: a -> Workflow a
  Ask  :: Asks x -> (x -> Workflow a) -> Workflow a
  Note :: Text -> Workflow a -> Workflow a
```

`Asks x` is the free applicative over `Question`. It denotes a finite ordered
group of questions that are put together. The denotation of a workflow is the
dialogue that puts the questions of each group in their written order and
erases every note. The equations that every operation satisfies are these.

```text
trace w (Done a)          = []
trace w (Ask qs k)        = events w qs ++ trace w (k (answers w qs))
trace w (Note t p)        = trace w p
run   w (p >>= k)         = run w (k (run w p))
trace w (p >>= k)         = trace w p ++ trace w (k (run w p))
run   w (panel qs)        = mconcat (map (answer w) qs)
trace w (panel qs)        = map (event w) qs
run   w (under s p)       = run (w . relabel s) p
under s (under t p)       = under (s <> t) p
```

`revising` and `revisingOn` are defined by the same clauses as their Lean
namesakes. A revision of bound `n` reviews first, stops at the first approval,
and performs at most `n` amendments. It returns the candidate together with its
ending.

A grouped question differs from a sequence of single questions in one respect
only, which the meaning does not observe. The host may serve the members of a
group at the same time.

## 2. The authoring surface

A workflow is an ordinary Haskell `do` block in the `Workflow` monad. A branch
is an `if` or a `case`, and a loop is a recursive function or one of the two
revision combinators. A workflow module imports `Agentic` and nothing else from
this package.

```haskell
harden :: Text -> Workflow Text
harden _ = do
  draft <- ask (text (model "author" `servedBy` "deep") [prompt|
    Draft a patch satisfying:
    {spec}
    Reply with a unified diff only.|])
  result <- revising 2 draft
    (\patch -> panel
      [ verdict (model "reviewer-correct") [prompt|...{patch}...|]
      , verdict (model "reviewer-secure") [prompt|...{patch}...|] ])
    (\patch objections -> ask (text (model "author") [prompt|...|]))
  case result of
    Settled patch -> do
      ok <- ask (flag (person "owner") [prompt|Apply this patch?...|])
      when ok (act (tool "apply") [prompt|Apply:...|])
      pure patch
    Unsettled patch -> pure patch
```

The vocabulary is the following.

| Name | Meaning |
|---|---|
| `model n` | An agent named `n` that answers and reads the working tree. |
| `tool n` | An agent named `n` that may change the working tree. |
| `person n` | The operator, answering in a Pi dialogue. |
| `runs cmd args` | A command that the host runs, with the prompt on its standard input. |
| `command n cmd args` | The same command under a name of its own. |
| `servedBy`, `thinking` | Set the model axis and the mode axis of a party's scope. |
| `redraw i` | Select independent draw `i` of a question. |
| `text`, `verdict`, `flag` | A question answered by text, a verdict, or yes or no. |
| `structured s` | A question answered by JSON that matches the schema `s`. |
| `ask q` | Put one question. |
| `askAll qs` | Put a group of questions together. |
| `act p t` | Request a change, at the acknowledgement code and with effect intent. |
| `panel qs` | Put a group of verdict questions and multiply the replies. |
| `panelText ms` | Put a group of text questions and fence each reply under its name. |
| `revising n a check amend` | The bounded revision that settles on approval. |
| `revisingOn n a check amend` | The bounded revision that a refusal abandons. |
| `under s p` | Enter the scope `s` for every question of `p`. |
| `note t` | Record a line of narration for the operator. |
| `[prompt|...|]` | A laid-out block of text with `{name}` holes. |

`Agentic.Answer` holds the trusted base that reads a reply. It is the port of
`Exec.norm`, `Exec.words`, `Exec.decodeFlag`, `Exec.decodeVerdict`, the four
deciders, and the fence `Dsl.block`. `Agentic.Schema` holds the structured
answer universe of `model/Agentic/Core/Schema.lean`, namely null, boolean,
integer, number, string, array, and object with named properties.

The catalogue of workflows is a list in `workflow/Catalogue.hs`. Each entry has
a name, a one-line summary, and a function from the argument text of the launch
command to a `Workflow Text`. The text that a workflow returns is its result.

## 3. The engine

`Agentic.Engine` interprets a workflow against a host that answers questions.
The engine holds two values in memory, the next step number and the answer
table. It writes no file and keeps no state between runs.

The engine handles one group at a time. For each question of the group it
consults the answer table. A question with consult or observe intent whose bare
question is in the table is reused, and no request is sent. An effect is always
put, and it empties the table, because an effect may change what any later
question answers. This is the rule of `execRequest` in
`model/Agentic/Core/AnnotatedExec.lean`, and it is the property that makes a run
denote in a single world.

The engine renders each remaining question for an agent as its words, the
format of `answerSpec`, and a line that says a program reads the final message.
It sends the whole group, and reads replies in any order. It decodes each reply with `decode`. An
unreadable reply is asked again once with `nudge` appended. A second unreadable
reply, or an error from the host, fails the run. The engine never records an
answer that nobody gave. The reply of a command is its exit status and its
output, read by the table of `answerOfExit`: a flag is the success of the
command, a verdict is approval on success and the first failing line otherwise,
text is the standard output of a successful command, and a failed command at
the text, acknowledgement, or structured code fails the run.

The executable `agent-cat` has two commands. `agent-cat list` prints the
catalogue as one JSON array. `agent-cat run NAME [ARGUMENT]` runs one workflow
and speaks the protocol below on its standard streams.

## 4. The protocol

The protocol is JSON lines. The engine writes events to standard output, and
the host writes replies to standard input.

| Event | Fields | Meaning |
|---|---|---|
| `note` | `text` | A line of narration. |
| `ask` | `id`, `group`, `attempt`, `code`, `intent`, `party`, `model`, `mode`, `draw`, `prompt`, `send` | A question for the host to serve. `prompt` is the authored text and `send` is the rendered text. |
| `reuse` | the fields of `ask`, and `value`, `say` | A question answered from the table. |
| `answer` | `id`, `raw`, `value`, `say` | The decoded answer to a question. |
| `unreadable` | `id`, `raw` | A reply that could not be read and is asked again. |
| `done` | `result` | The run succeeded with this result. |
| `failed` | `error` | The run failed. |

A `party` is an object with a `kind` of `model`, `tool`, `person`, or
`command`, a `name`, and for a command its `argv`. A reply is
`{"id": n, "text": t}`, with an `exit` status for a command, or
`{"id": n, "error": e}`.

## 5. The Pi extension

`ext-pi` is the only front end. It starts the engine, serves its questions, and
shows the run.

The extension serves a question by the kind of its party. A model or a tool is
served by a new agent session inside the Pi process, created with the model
registry and the credentials of the running Pi. Each question has its own
session, so the reply depends on the question alone. A model has the tools
`read`, `grep`, `find`, `ls`, and `bash`, and a tool has `edit` and `write` as
well. The model axis of the scope selects the Pi model, through an optional
alias table in `~/.pi/agent/agent-cat.json`, and the mode axis selects the
thinking level. A question with neither uses the model of the conversation. A
person is served by a Pi dialogue chosen by the code: a confirmation for a flag,
a choice of approval, objection, or refusal for a verdict, and an editor for
text. A command is served by running it in the project directory.

The extension registers three commands.

| Command | Action |
|---|---|
| `/wf [NAME [ARGUMENT]]` | Start a workflow. Without a name it offers the catalogue. |
| `/wf-view` | Open the inspector on the latest run. |
| `/wf-stop` | Stop the running workflow. |

The run is visible in four places. A widget above the editor shows the workflow,
its elapsed time, the latest note, and the most recent steps, each with its
state, party, code, model, and the answer as the engine read it. The footer
shows a one-line status. Each completed step is appended to the conversation as
an entry that expands to the full prompt and response, and these entries are
outside the context of the conversation model. The inspector is a full view of
the run: a list of steps beside the selected step, with its prompt, the tool
calls of its agent, its response as it streams, the decoded answer, the model,
and the token usage. The result of a finished run is sent to the conversation
as a message, so the operator can continue to work with it.

The extension also writes every event of a run to
`~/.pi/agent/agent-cat/runs/RUN.jsonl` as a record.

## 6. Conformance

The conformance slice checks the Haskell library against the Lean model without
running Lean. The frozen corpus under `bisim/corpus` holds two kinds of entry,
and each was computed by the Lean oracle.

The string entries pin the trusted base. The test applies `norm`, `wordsOf`,
`decodeVerdict`, `decode`, `say`, the deciders, and `block` to each request and
compares the result with the frozen reply.

The program entries pin the observations. For each retained program the test
holds the same workflow written in the authoring surface. It computes `trace`
in every world of the entry and compares the events, the fresh bill, and the
memo bill with the frozen reply. The retained programs are the two examples
`hello` and the flagship, the nine semantic entries that cover sharing, draws,
both revisions, and the three endings, and three entries for the verdict
panel, the text panel, and commands.

`bisim/lean` keeps the oracle and the corpus generator, so that regenerating the
corpus remains a check that the Lean model still says what the frozen replies
say.

A second test drives the engine through its protocol with a scripted host. It
checks reuse, the effect rule, the single retry, and the failure of an
unreadable reply.

## 7. Layout

```text
model/       the Lean model
bisim/       the Lean oracle, the corpus generator, and the frozen corpus
dsl/         Agentic, Agentic.Workflow, Agentic.Answer, Agentic.Schema, Agentic.Prompt
engine/      Agentic.Engine and the agent-cat executable
workflow/    the catalogue and the workflows
test/        the conformance test and the engine test
ext-pi/      the Pi extension
bin/         the launcher that builds and runs the engine from a checkout
doc/         this document, the guide, the manual, and the research records
```

## 8. Verification

The gates are the following.

| Gate | Command |
|---|---|
| Haskell build | `direnv exec . test/cabal.sh build all` |
| Conformance and engine tests | `bisim/ci/tier0.sh` |
| Corpus regeneration | `bisim/ci/tier1.sh` |
| Lean model | `(cd model && direnv exec . lake build)` |
| Extension | `ext-pi/ci/check.sh` |
| Documentation | `make -C doc check` |
