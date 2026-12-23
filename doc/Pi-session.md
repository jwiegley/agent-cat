# Dialogues in a live Pi session

This note compares candidate meanings for an extension of `agent-cat` at
`87db3bc`. It distinguishes requirements on an interaction from facilities
available in a particular Pi build. The design extends the dialogue by
composition. It leaves the fixed-world specification intact.

## The observation that changes

Consider asking twice, “What was my previous question?” The second occurrence
must reach the conversation even if the first succeeded. In contrast, two
reviewers in a panel must not read one another’s replies, and a back-translator
must not receive the source. Selecting the same model for all three purposes
does not make these the same kind of interaction.

In `model/Agentic/Core/Dlg.lean`, a dialogue denotes its answer and ordered
transcript in every world. A world gives one typed answer to each question.
`not_forcing` exhibits the consequence for repeated questions: a continuation
that requires two different answers to the same question is unobservable.
`forcing_of_fresh` identifies a sufficient condition for recovering equality
of trees. Changing the cache cannot change either fact.

`dsl/src/Agentic/Workflow.hs` groups independent questions in the free
applicative `Asks`. `engine/src/Agentic/Engine.hs` shares answers within and
between groups. Effects bypass the table and clear it. In
`model/Agentic/Core/Request.lean`, `Intent.effect` has code `.ack` only.
A conversation turn both changes the history and returns information. Calling
it an acknowledgement loses its answer, while calling it a consultation
permits reuse. Changing a draw distinguishes two questions but expresses no
causal relation between them.

In `ext-pi/src/host.ts`, a model role starts a fresh in-memory session. A
role name identifies a party, not a session. The translation and tier routes
in `ext-pi/src/index.ts` provide further isolation. Today the extension sends
a final report even when the result is already visible. A live response must
not reappear as a second copy in the next model context.

## Candidate meanings

A candidate must express both examples, admit a precise equality and remain
simple enough to calculate the meaning of a composite from its parts.

| Candidate | Test |
| --- | --- |
| A fixed answer sheet for every question | It retains the current theorem statements but cannot distinguish successive live answers to the same prompt. |
| A function of an initial session snapshot | A snapshot cannot determine a future operator decision or a tool refusal. Treating it as writable also gives the workflow authority that belongs to Pi. |
| A dialogue against a respondent whose answer may depend on the preceding exchanges | This permits fresh replies. A constant respondent for ordinary questions recovers the old observation. The trace must distinguish requests, outcomes and order, including interruption. |
| A function from an entire future event stream to an answer | Without a causality condition it admits decisions based on replies not yet requested. It also assumes a final answer for an extension that may remain installed. |

The third candidate permits a finite interaction to denote a coherent answer
or interruption and a transcript for every causal respondent and prior
history. For example, if `p` produces `a` and trace `u` after history `h`,
`p >>= k` must interpret `k a` after `h ++ u`, not after `h`. If `p` stops,
no event of `k` may appear. Equality compares both observations for every
such input. A test of conservativity is that embedding an old dialogue in a
respondent that answers from a fixed world recovers both `run` and `trace`
after projecting old events. This is a proposed proof obligation, not a
claim that Pi supplies a fixed world.

An extension adds another question: what should happen at each invocation?
A goal can be paused indefinitely, even though handling the pause finishes.
One candidate is a family of finite dialogues indexed by incoming events,
with private state passed between invocations. Its observations concern every
finite prefix. This does not require an unbounded computation to be a member
of the inductive `Dlg`, or assert that any external service eventually replies.
A single long-running script is simpler for a conversation, but it cannot
answer a tool call by waiting for the very turn that is waiting on that tool.

## Related work

The following comparisons concern ways to realize the observations. They
do not establish which observations the specification should admit.

* [Yi](https://github.com/yi-editor/yi) distinguishes buffer actions, editor
  actions and external I/O. This suggests testing the authoring interface by
  whether a two-prompt script needs to mention session management at all.
* [Haxl](https://engineering.fb.com/2014/06/10/web/open-sourcing-haxl-a-library-for-haskell/)
  gives identical requests a stable answer for the duration of a computation.
  This explains why sharing helps independent consultations and why it would
  suppress a repeated live instruction.
* [Interaction Trees](https://arxiv.org/abs/1906.00046) separate typed events
  and continuations from their handlers. Their coinductive treatment of
  divergence is more general than the current finite dialogue. The
  [coroutine transformer](https://hackage.haskell.org/package/monad-coroutine)
  illustrates how suspension can be represented separately from base effects.
  Neither device alone specifies who may resume an interaction.
* [Neovim remote plugins](https://neovim.io/doc/user/remote_plugin/) declare
  commands and event handlers in a language other than the host language.
  A synchronous request blocks its caller. A notification cannot supply a
  return value. This distinction matters when Pi requires a tool result
  before it can finish a turn.
* [Durable Task external events](https://learn.microsoft.com/en-us/azure/durable-task/common/durable-task-external-events)
  distinguish the recipient from the event and discuss duplicate delivery.
  An answer to an old request must not resume a new one. This requirement
  does not imply durable delivery or justify adding a store to `agent-cat`.

## Pi capabilities and limits

The observations below refer to the installed Pi 1.11.0 package selected by
`PI_PACKAGE_DIR`, in particular `dist/core/extensions/types.d.ts`,
`dist/core/extensions/runner.js` and `dist/core/agent-session.js`. The
[public extension guide](https://docs.pi.dev/latest/extensions) describes
submission and lifecycle events. The local task-turn API requires a separate
capability check rather than an assumption about all builds of Pi.

| Requirement | Host evidence and consequence |
| --- | --- |
| Submit a default prompt | `startTaskTurn` reserves the current session and dispatches `sendUserMessage` through `prompt`. It supplies an id, a completion promise with messages and an owned abort operation. Busy or competing submissions can fail. Ordinary `sendUserMessage` returns no handle on `ExtensionAPI`. |
| Match typed input | The conversation receives a user message, but input hooks see source `extension`, not `interactive`. Template expansion also dispatches slash commands, which may consume input without producing an assistant answer. Untagged prompt text and identical hook provenance are different requirements. |
| Deliver the answer | A tool turn can include several assistant messages. The final response must come from the owned turn, not the last global message. An abort, a provider error or a handled input with no answer is not a successful blank reply. `agent_end` can precede retries and compaction. `agent_settled` is not a request identifier. |
| Read context and select a model | `ExtensionContext` supplies live getters for the model and scoped models, the session manager, usage and the system prompt. An active branch is not the final provider request after context hooks. `pi.setModel` can refuse a selection. Registry credentials are not workflow data. |
| Invoke tools | `pi.getAllTools` supplies metadata. Only `ExtensionToolContext` supplies `tools` and `executeTool`, with validation, permission hooks, cancellation and nested call identity. The command context does not. A shell command or direct call to a tool implementation is not equivalent. |
| Handle events | Command, tool and lifecycle callbacks have different authority. A handler must not wait for an operation whose completion depends on that handler returning. Shutdown and branch changes invalidate outstanding work for the old owner. |

## Reference behavior to compare

The installed references are `pi-ask-user` 0.17.2 (`index.ts`, `question.ts`),
`pi-smart-router` 1.5.0-jw.2 (`src/commands.ts`, `src/tier-query.ts`,
`src/router.ts`) and `pi-goal-x` 0.39.4 (`README.md`, `docs/architecture.md`,
`docs/host-rpc.md`, `extensions/goal-events.ts`). The following describes the references, not
a list of features to reproduce. The examples exercise composition, not
a replacement for any installed extension.

| Area | Observable behavior |
| --- | --- |
| Questions | A poll distinguishes one selection from several. Choices can carry descriptions. A yes or no answer differs from cancellation. Long-form input preserves line breaks. The reference also supports freeform alternatives, comments, timeouts and groups of independent questions. |
| Routing | The router exposes eligible tiers for the requesting session, distinguishes a manual choice from its own virtual models and checks selection failure. A routing example needs to inspect live eligibility, make a decision in Haskell and establish which model handles the next turn. Selecting a model does not implement a virtual provider. |
| Goal entry | Guided and direct creation support regular and ordered plans. Drafting includes questions, revision, explicit confirmation and cancellation before work starts. |
| Goal ownership | Several goals may be open. Focus is branch-local and under operator control. Listing, switching, unfocusing, revising, pausing, resuming and clearing are distinct operations. |
| Tasks | Nested tasks have stable identities, ordering, evidence, skip reasons and completion requirements. Plan changes may require approval. Invalid batches must not partially update the plan. |
| Model interaction | Seven tools cover creation, inspection, lifecycle, plan editing, task updates, questionnaires and proposals. Context reminders and guards prevent stale checkpoints or stopped turns from authorizing work. |
| Continuation | Scheduling distinguishes readiness, waiting, idle limits, run allowances, interruption, compaction, retry and token exhaustion. A budget limit does not imply completion. |
| Acceptance | Explicit verification runs before an optional independent audit. Rejection leaves work open with feedback. Approval and archival are distinct from requesting completion. |
| Controls | Status, dashboard, expanded tree, shortcuts, settings and recovery expose the same state. The reference also offers host RPC, external modules and configurable presentation. |
| Durability | The reference uses project goal files, locks, revisions, a ledger and recovery procedures in addition to Pi session entries. Pi entries alone can reconstruct a branch, not a shared project pool. Calling the reference extension over RPC would demonstrate control of that extension, not an implementation in Haskell. |

## Design by composition

A script is a finite dialogue whose next exchange may depend on the replies
so far. Its meaning is the outcome and history for every causal respondent
and initial history. The result of handling an extension event also includes
the new private state on success. This state belongs to the author. It is not
a copy of Pi that the author can overwrite.

### Observations and equations

Let `I` index live requests and `R i` be the reply type of `i`. A history is
a list of ordinary `Event` values and live exchanges `(i, Except Stop (R i))`
in order. A respondent supplies an ordinary world for each live prefix and
an outcome for each live request given the history so far. The world depends
only on the live prefix. In particular, appending ordinary events cannot
change that world. The live respondent may see both kinds of event.

```text
Script A       ≅ Respondent → History → (Except Stop A, History)
SessionT S M A ≅ S → M (A × S)
```

These equations describe observations of generated computations, not a
license to replace the history. A pure result leaves it unchanged. The
history in the result includes the supplied prefix. The error is inside the
pair so that stopping cannot retract an already visible prompt. Private
state is inside the success result so that stopping does not publish an
unfinished state change. Equality is pointwise equality of observations.
Only the driver interprets requests as I/O.

Write `E ρ p h` for the observation of `p` and `ω` for the ordinary world
selected by the live prefix of `h`. The following equations are proved in
`model/Agentic/Core/Script.lean`.

| Law | Equation | Consequence |
| --- | --- | --- |
| D1 | `E ρ (embed p) h = (ok (run ω p), h ++ map old (trace ω p))` | An ordinary dialogue contributes precisely the old answer and trace, including repeated logical questions. |
| D2 | `embed (pure a) = pure a` and `embed (p >>= k) = embed p >>= (embed ∘ k)` | Splitting an ordinary workflow cannot select another world. A world indexed by the entire history fails this test. |
| D3 | `E ρ (exchange i) h = (r, h ++ [live i r])` where `r = ρ.reply h i` | Each occurrence is put once. A second identical request can have a different answer. |
| D4 | If `E ρ p h = (ok a, h′)` then `E ρ (p >>= k) h = E ρ (k a) h′`. If it is `(error e, h′)` then the composite has that same observation. | The continuation sees the actual history or never runs. |
| D5 | `runStateT (lift p) s = (fun a => (a, s)) <$> p` and `runStateT (p >>= k) s = runStateT p s >>= fun (a,t) => runStateT (k a) t` | Lifting preserves local state. Only the successful continuation supplies the next state. |

The standard `ExceptT` over history state and `StateT` for private state
supply composition. One can calculate `embed` directly from D1. Substitution
in D2 leaves `Dlg.run_bind`, `Dlg.trace_bind`, list concatenation and the
invariance of the live prefix under ordinary events. D3 determines the
single-request action, and D4 determines how the interpreter threads it.
There is no exchange law for two live requests. The equations do not imply
that a provider is deterministic, that cancellation reverses a tool call,
that an arbitrary Haskell computation terminates or that every Pi session
is a fixed world. The existing annotated executor still governs ordinary
requests. Its fixed-world conclusions retain their original hypotheses.

The following footprints come from Lean 4.30.0 with `#print axioms`.
No existing theorem needs a new hypothesis.

| Law | Theorem in `Agentic.Core.Script` | Axioms |
| --- | --- | --- |
| D1 | `observe_embed` | None |
| D2 | `embed_pure`, `embed_bind` | `propext`, `Quot.sound` |
| D2 | `live_append_trace` | `propext` |
| D3 | `observe_exchange`, `repeated_live` | None |
| D4 | `observe_bind` | None |
| D5 | `lift_run` | `propext` |
| D5 | `state_bind` | None |

The witness `repeated_live` asks the same unit request twice. A respondent
that returns the length of the preceding history yields `(0, 1)`. The
Haskell test in `engine/ci/Script.hs` compares the corresponding logical
observations with a scripted respondent and separately checks physical
requests against the answer table.

### Authoring surface

The following examples illustrate the authoring surface. A
workflow author imports `Agentic`. The default model is a conversation
operation, not a role whose name the host must recognize. `prompt` remains
the existing quasiquoter. Ordinary `ask (text (model name) body)` retains
its meaning, including when `name` happens to spell `default`.

```haskell
outline :: Text -> Script ()
outline subject = do
  draft <- send subject
  audience <- ask (choose "Audience" ["Maintainers", "Users"])
  detail <- ask (longForm "What needs more explanation?")
  revise <- ask (yesNo ("Revise this draft?\n" <> draft))
  when revise $ do
    _ <- send ("Revise for " <> audience <> ": " <> detail)
    pure ()
```

`send` submits the supplied text without the engine’s answer instructions,
retry nudge or a hidden correlation tag. It returns the final assistant text
from that submission. An input consumed without a reply stops this operation
with a distinct diagnostic. The first reply is available to Haskell and
already in the conversation, so the second prompt need not quote it.
`choose` and `chooseMany` associate choices with values by position, not by
parsing labels. Invalid selections fail rather than inventing a value.
Cancellation stops the interaction and is not a negative vote. The forms
are fresh exchanges, not entries in `Asks`. `embed` brings a whole ordinary
workflow, including grouped questions, into a script.

`SessionT s m` is a state transformer with ordinary `get`, `put`, `modify`
and `lift`. The library supplies live capabilities for the appropriate base
computation. A command can inspect the active model, eligible choices,
context usage and recent active messages, select a model and submit a turn.
A tool handler can discover callable tools and invoke them through Pi. It
cannot wait for a new conversation turn. The choice of base computation
expresses this difference at the type level. A handler has no ambient `IO`.

```haskell
route :: Text -> SessionT Int Script Text
route body = do
  models <- availableModels
  target <- lift (ask (choose "Use which model?" models))
  selectModel target
  modify (+ 1)
  lift (send body)
```

The routing example in `workflow/Conversation.hs` uses the live context to
propose a target before requesting consent. A refused selection must prevent accidental dispatch
on the previous model. A successful selection is a real Pi session change,
not an implicit dynamic scope or a promise to restore a stale selection.

### Representation and host boundary

A pure function on histories can evaluate a supplied respondent, but cannot
by itself suspend to obtain the next reply from Pi. A second workflow
interpreter would also have to duplicate `Asks`, rendering, identity and
batching. Instead, represent a script by
composition of two kinds of actions: an embedded `Workflow` and an indexed
live operation. An interpreter supplies the two interpretations and uses
ordinary monadic composition. The mathematical interpretation is D1 and D3.
The engine interpretation uses the existing question interpreter and a
single fresh request at each live boundary. Both share step allocation.
Live operations are never grouped, memoized, silently retried or routed to
a fresh agent. The answer table cannot cross a live boundary. Logical events
include ordinary reuse even when no physical question is sent.

| Level | How it is observed | Limit |
| --- | --- | --- |
| Lean | Evaluate an interaction at a respondent and prefix. | The equations are exact for the modeled observations. There are no transport types here. |
| Pure Haskell | Interpret the same program at scripted, typed replies. | Check ordered requests, answers, stops and private state. Keep constructors that grant authority out of the authoring surface. |
| Engine | Decode a correlated reply for the outstanding operation of this run. | JSON, process lifetime and UI details belong below the pure library. Invalid replies do not count as answers. |
| Pi | Compare the active branch, model, tool events and visible result with the submitted operations. | A reply id and a model name do not prove the UI displayed an answer. This requires integration evidence. |

The Haskell catalogue distinguishes command workflows from tool handlers.
Only explicitly declared tool handlers become Pi tools. An operator command
cannot lend its authority to the model. The shared host must not expose the
rest of the catalogue as a general tool, invoke private tool implementations
or ask a model to simulate an operator decision. A tool invocation is a
separate finite interaction. It cannot block on its parent turn. A turn
handle owns cancellation only for its own run. Late callbacks from a retired
session must not touch a successor.

Normal prompt expansion is enabled with truthful extension provenance. This
is equivalence of ordinary conversation behavior, not an assertion that an
extension is the keyboard. The installed [pi-ask-user](https://github.com/edlsh/pi-ask-user)
marks its tool as model-only. Its events report outcomes, not requests,
and its broker binds a question to an actual assistant tool call. It has
no public command dialog API. Scripts therefore use Pi’s native selection
and editor dialogs. Repeated selection implements a poll with several
answers. The model can still use the installed extension during a turn.

The mixed example combines an active conversation with isolated reviews
and an operator decision. The goal example uses a bounded plan, action,
review and stop loop. It requires neither a persistent goal manager nor a
general event subscription system. State belongs to one invocation. If a
later workflow needs recovery, Pi already provides branch-local entries.
The examples add no ledger, visual toolkit, external RPC or plugin system.

### Acceptance criteria

1. Build the Lean model, inspect axiom footprints for D1 through D5 and
   exercise a respondent that answers the same live request differently
   twice. Leave existing theorem statements and the frozen corpus intact.
2. Compare Lean and pure Haskell observations on matching finite scenarios:
   an ordinary repeated question, two live exchanges, an interruption after
   success and a private state update. Locate disagreement first in the
   logical trace, then in request encoding, then in host execution.
3. Check the paired engine and extension with the repository gates. Include
   malformed or stale replies, identical prompts, denied tools, failed model
   changes, cancellation, session replacement and isolation of old workflows.
4. In an actual Pi session, compare ordinary typed and scripted prompts.
   Verify the exact user text, final assistant response seen by Haskell,
   prior conversation access and absence of duplicate reports. Exercise
   polls, refusal, cancellation and multiline input. Check model selection
   and permitted and blocked nested calls through the real Pi pipeline.
5. Run the mixed review, routing and bounded goal examples. Demonstrate
   that the operator can stop the loop and that its bound holds even if
   review never succeeds. Compare those observations with the reference,
   not with its display or persistence mechanisms. A scripted provider
   tests Pi integration but cannot establish real provider behavior.

The integration test in `ext-pi/ci/script.test.mjs` starts the installed
Pi CLI with the paired engine and extension and a deterministic provider.
Its RPC client answers Pi’s native dialog requests and examines the actual
session messages and tool events. It does not test terminal rendering or a
remote model. The following comparison records the scope of the goal example.

| Reference capability | Observation in the Haskell example |
| --- | --- |
| Plan and authorize | A plan reaches the current conversation. The operator can stop after the first isolated review, before any requested action. |
| Progress and review | Each authorized action returns a new report. A separate reviewer receives that report and the objective, not the session or tools. |
| Continuation allowance | Private state counts down from three. The fourth review permits no further action. There is no automatic scheduling. |
| Completion | Stopping ends this invocation. It does not assert that a task tree, verification contract or independent audit has passed. |
| Persistent management and presentation | Goal pools, recovery, budgets, dashboards, settings and external integrations are outside the example. No reference extension is replaced. |

These checks distinguish a failure of the equations from a failure of the
host to realize them. Passing the latter checks on selected examples is not
a proof of the former.
