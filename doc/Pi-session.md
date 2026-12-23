# Dialogues in a live Pi session

This note compares candidate meanings for an extension of `agent-cat` at
`87db3bc`. It distinguishes requirements on an interaction from facilities
available in a particular Pi build. The candidates are proposals, not changes
to the Lean specification.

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
`docs/host-rpc.md`, `extensions/goal-events.ts`). The following are comparison
criteria, not results of integration tests.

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

The tool authority boundary and the scope of goal recovery need explicit
resolution before implementation. A comparison must name any behavior that
requires a different Pi API or falls outside the agreed scope. No test of a
simulated host can settle these questions.
