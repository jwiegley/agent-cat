# Write a Haskell workflow for Pi

Pi runs workflows from the catalogue compiled into `agent-cat`. Add a Haskell
module, register it in the catalogue, and build the paired engine and Pi
extension.

## Work in the current conversation

Use a `Script` to automate what you would otherwise type in Pi. For example,
these commands submit a prompt, request independent reviews, propose a model
for the next turn and run a short planning loop, respectively.

```text
/wf chat Summarize the approach we agreed on above.
/wf workshop Draft a note explaining the trade-off we just discussed.
/wf route Compare the two approaches in this conversation.
/wf goal Identify the cause of the failing test and propose a correction.
```

`chat` sends the initial prompt, then offers **Continue** or **Exit**. Continue
opens a multiline editor for the next message. Exit ends the workflow without
sending another turn. Cancelling either dialog stops the workflow.

`send` submits its argument to the selected model through the current Pi
session. Pi displays the user message and the assistant response. The script
receives the final assistant text, without the intermediate tool calls or
private reasoning. The next turn sees the same conversation. Repeating a
prompt sends it again. Pi does not receive a second copy as a workflow report.

Use a Pi build with `ExtensionAPI.startTaskTurn`, such as the tested managed
Pi 1.11.0 build. A missing capability or busy session stops the request rather
than sending it to a separate agent. Pi expands templates and dispatches
extension commands. Input hooks see the source as `extension`. A command or
hook that consumes the input without an assistant reply stops `send`, as do
an aborted turn, a provider error and an incomplete reply. Do not pass
untrusted text beginning with a slash directly to `send` when it should be
quoted as data. The command may run before the script detects a missing reply.

### Write a conversational script

Save the following as `workflow/FollowUp.hs`. Both questions after the first
turn go to the operator. The script receives the original reply and need not
paste it back into the conversation.

```haskell
{-# LANGUAGE OverloadedStrings #-}

module FollowUp (followUp) where

import Agentic
import Control.Monad (void)

followUp :: Text -> Script ()
followUp request = do
  draft <- send request
  revise <- ask (yesNo ("Revise this reply?\n" <> draft))
  when revise $ do
    guidance <- ask (longForm "What should change?")
    void (send ("Revise the preceding reply as follows:\n" <> guidance))
```

Add `FollowUp` to `agentic.cabal`, import `FollowUp (followUp)` in
`workflow/Catalogue.hs` and add this entry to `catalogue`:

```haskell
ScriptEntry "follow-up" "Revise a reply on request." "request" followUp
```

Build and launch as described below, then enter `/wf follow-up Draft a note.`
in Pi. Only a catalogue entry and a Haskell module are required.

`ask (choose title choices)` returns one label. `ask (chooseMany title
choices)` lets the operator toggle choices and select **Done** to return one
or more labels in the original order. `yesNo` returns a Boolean and
`longForm` preserves line breaks. Each form opens a fresh native Pi dialog.
Cancellation stops the script and does not count as a negative answer. The
installed `pi-ask-user` exposes a model-only tool rather than a command dialog
API. The model may still use it during a turn. Scripts need no additional UI
extension.

### Combine a conversation with isolated agents

Use `embed` to include an ordinary `Workflow` in a script. In `workshop`,
`send` obtains the draft, then `embed (panelText questions)` asks the selected
reviewers in one group. The reviewers receive their respective prompts without
conversation history, project context or tools, as in `translate`. Only the
material included in each prompt reaches that reviewer. The script asks for
consent before forwarding the reviews to the conversation.

A model role such as `model "reviewer"` names an independent party. Even
`model "default"` is a role, not a special spelling for `send`. Ordinary
questions can share answers until an effect or a live exchange invalidates the
answer table. Live turns and operator forms never share answers. See
`workflow/Conversation.hs` for the complete examples.

### Use state and inspect Pi

`SessionT s Script` is the standard strict `StateT` over a script. Supply
an initial value with `evalStateT` or retain the final state with `runStateT`.
Use `get`, `put` and `modify` for private state and `lift` for script actions.
The value of `s` belongs to this invocation. Pi remains authoritative for
its own state.

```haskell
countTurn :: Text -> SessionT Int Script Text
countTurn body = do
  answer <- lift (send body)
  modify (+ 1)
  pure answer
```

`context` reads the current model, context usage when known and the active
user and assistant messages as text. This view excludes system instructions,
reasoning, tool results and images. It is not the exact provider payload.
`availableModels` reads the current Pi scope. `selectModel` accepts an exact
`provider/id` in that scope and stops on refusal. The selection persists in
the session. To exercise `route`, start Pi with `--models` listing eligible
models in order from economical to capable. The script proposes the last
model for a request longer than 1,000 characters or a conversation with at
least six visible messages. Otherwise it proposes the first. It asks before
switching or sending. With an empty scope it offers the current model only.

`goal` asks for a plan, obtains an independent assessment and lets the
operator stop or authorize one action. It reviews each result and permits at
most three actions. These are conversation turns, not limits on the tools a
model may use within a turn. A request to plan without acting is an instruction,
not a permission boundary. Unlike `pi-goal-x`, this example does not manage
persistent goals, track task trees, resume autonomously or certify completion.

### Write a Pi tool in Haskell

Only an executing Pi tool receives authority to invoke other tools. In
`SessionT s ToolScript`, `availableTools` lists the callable tools and
`callTool name arguments` returns `ToolReply` with `toolText` and
`toolDetails`. Pi validates the request and applies its normal permission
hooks. A blocked or failed call stops the handler. A tool handler cannot use
`send` to wait on its own parent turn, and a command cannot use `callTool`.

See `workflow/Excerpt.hs` for a handler that calls Pi’s `read` tool. Register
such a handler in the separate `tools` list in `workflow/Catalogue.hs`. The
same `Fields` declaration supplies Pi’s parameter schema and the Haskell
argument projection.

```haskell
ToolEntry "wf_excerpt" "Read the first five lines of a file through Pi."
  (textField "path") excerpt
```

Set `AGENT_CAT_TOOLS=1` when starting Pi to register the tool catalogue.
By default no Haskell tools are registered. Enabling it exposes every declared
`ToolEntry` to the model, but no `/wf` command. Load only a trusted build.
For example, ask the model to use `wf_excerpt` on `HOWTO.md`.

## Translate a passage or a document

Select a model in Pi and submit the source in the same message as the command.
The following examples use inline text and a filename relative to the session
directory. A filename with spaces needs no quotation marks.

```text
/wf translate The friends gathered to pray for the children of the village.
/wf translate ای دوست، در راه عدل گام بردار.
/wf translate يا أهل العالم، اسلكوا سبيل العدل.
/wf translate ./Source texts/letter.txt
```

The command accepts multiline text or a regular UTF-8 file. A single line
that names an existing file selects that file. Absolute paths, paths beginning
with `./`, `../` or `~/`, and names ending in `.txt`, `.md` or `.org` are
also treated as filenames when missing. Use `--text` before literal text
that resembles a path, or `--file` before an ambiguous filename. Pi sends
the source to the selected model. The workflow does not write any files.

The predominant script determines the direction for the whole document.
English goes into Persian. Persian and Arabic, including passages that mix
the two, go into English. The workflow uses the terminology and institutional
register of the Bahá’í World Centre for Persian and the translation register
of Shoghi Effendi for English. The input limit is 16 MiB and 64 sections of
about 2,000 words each. Divide very long passages at natural boundaries.

The workflow prepares a brief, drafts the translation and conducts two
rounds of independent back-translation, specialist review and synthesis.
Each full section requires 19 model calls, including six concurrent reviews
per round. A short English source of fewer than 25 words retains the fidelity
review alone. A Persian or Arabic phrase may bypass review only if the brief
identifies a fragment and the length and punctuation checks agree.

The workflow matches glossary decisions and translation units by their
identifiers, regardless of their order in a reply. When a brief, draft,
back-translation, synthesis or verification reply fails validation, the
model receives the diagnostic and one chance to produce a complete
replacement. A second failure stops the run without returning a
translation.

Only the final report enters the conversation. It contains the complete
translation after every section passes verification, or an error if the run
fails. `/wf-view` shows the intermediate steps. These checks do not establish
linguistic accuracy or confer authority on a translation.

Use the paired Nix build and the Pi launch command under **Run in Pi** below
when the installed catalogue does not yet include `translate`.

## Consult a smart-router tier

In a Pi session with agent-cat and a smart-router that provides the live tier
query, enter:

```text
/wf consult high What is the age of the universe?
```

The first word selects a tier if it is `low`, `medium`, `high`, or `super`,
regardless of case. Otherwise the whole argument is the question and the
tier is `super`. Body lines in the same submission remain part of the question.
A later submission is not appended.

The router supplies the eligible models in the current session scope and
order. Each distinct provider in the requested tier contributes through its
first eligible model. The first eligible SUPER model judges every round,
even when it is also a panelist. The first round gathers independent replies
in parallel. The judge distinguishes what all contributors agree on from its
own synthesis and any remaining disagreement. If there is no common ground,
the judgment says so. The panel receives all three parts when it reconsiders
the question. The consultation stops on agreement or after three rounds.

The result names the scope, tier, participants, judge, and final round.
`/wf-view` shows the individual replies. A missing router, empty panel,
missing SUPER judge, or failed participant stops the consultation. No other
scope, fallback role, or conversation model supplies a substitute.

The input to `consult` is a read-only routing snapshot, not access to the live
session. Once the panel is selected, the workflow is an ordinary dialogue:
the same snapshot and replies produce the same result and trace. Pi checks
scope and eligibility again for each request: the requested tier for a
panelist, and SUPER for the judge. Membership in another tier is irrelevant. A
routed request contains the workflow prompt, with no tools or conversation
history. It uses the session thinking level unless the workflow specifies one.
Transient provider failures are retried on the same model according to Pi retry
settings, with scope and eligibility checked again before each attempt.

## Write and register the workflow

Save this module as `workflow/Greeting.hs`. It takes a name, asks the operator
for a Boolean answer, and returns text. It makes no model call.

```haskell
{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE QuasiQuotes #-}

module Greeting (greet) where

import Agentic (Text, Workflow, ask, flag, person)
import Data.String.Interpolate (i)

greet :: Text -> Workflow Text
greet who = do
  ok <- ask (flag (person "operator") [i|Greet #{who}?|])
  pure (if ok then [i|Hello, #{who}!|] else "No greeting.")
```

The `i` quoter from `string-interpolate` inserts the value of each `#{…}`
expression. For an indented multiline prompt, use `__i` from the same module.
It strips the block's common indentation without changing the inserted text.

Add `Greeting` to the library's `exposed-modules` in `agentic.cabal`. Import
`Greeting (greet)` in `workflow/Catalogue.hs`, then add this element to the
`catalogue` list:

```haskell
Entry "greet" "Greet someone on confirmation." "name to greet" greet
```

The first field is the `/wf` name. The second describes the workflow in the
picker. The third labels the argument prompt. The fourth builds the workflow
from that argument. A `TierEntry` instead receives a `Panel` from the session
and the question after the optional tier. See `workflow/Consult.hs` for its
builder. A `DocumentEntry` receives the unsplit text or filename through
standard input. Each model request receives only its own prompt and has no
tools or conversation history. The translation workflow uses this isolation
so that a back-translator cannot read the source. Returning `Left` reports a
failure rather than a workflow result.

## Combine questions and read their replies

Use `askNamed` when independent questions have names that must accompany their
answers. For example, `askNamed [(ref, questionFor ref) | ref <- members panel]`
puts the questions in one group and returns the `(ref, answer)` pairs in the
same order. Labels need not be unique. Use `panelText` when the next reader
needs the replies as named, escaped text blocks instead of pairs. Use a
separate `ask` when an earlier answer determines the next question. When a
prompt calls for JSON rather than fenced text, `jsonText contributions` renders
the pairs as JSON and preserves their order.

A `Fields a` description gives each required JSON property a distinct name and
combines the typed values with ordinary applicative notation. For example,
`(,) <$> textField "title" <*> textListField "items"` describes an object
with a text title and an array of text items. `askRecord` sends one question
with that schema and projects the answer as a `Maybe` value. The author does
not repeat the property names in a parser. A reply that fails the schema
follows the existing structured decoder. Whether a well-formed answer is
useful, such as whether its title may be blank, remains a workflow decision.

Use `reviseWith AmendOnRefusal` when a reviewer declining to answer is reason
to amend the candidate, or `reviseWith AbandonOnRefusal` when it must end the
revision immediately. The numeric bound counts amendments, not reviews. The
initial candidate is reviewed even when the bound is zero. The earlier names
`revising` and `revisingOn` remain available for these respective policies.

## Build the package

Use Nix and direnv from the repository root. If the checkout does not yet have
an `.envrc`, create it with `use flake` on its own line, then run
`direnv allow .`.

Nix builds from Git-visible files. Mark the new module for inclusion without
staging its contents, then build and check the catalogue:

```sh
git add --intent-to-add workflow/Greeting.hs
out=$(direnv exec . nix build --no-link --print-out-paths .#agent-cat)
"$out/bin/agent-cat" list
```

The list should include `greet`. The output contains both the compiled engine
and its matching Pi extension. To check translation without contacting a
provider, set `PI_PACKAGE_DIR` to the installed Pi package directory and run
these commands with `out` set as above:

```sh
direnv exec . env PI_PACKAGE_DIR="$PI_PACKAGE_DIR" ext-pi/ci/check.sh
direnv exec . node --experimental-transform-types ext-pi/ci/translate.test.mjs "$out/bin/agent-cat"
```

## Run in Pi

Start a new Pi session in the project where the workflow should run. Load the
extension from the build output. `--no-extensions` prevents a configured copy
from also loading. Clearing `AGENT_CAT` selects the engine paired with this
extension.

```sh
cd /path/to/project
env -u AGENT_CAT pi --no-extensions -e "$out/ext-pi/src/index.ts"
```

In Pi, enter `/wf greet Ada` and confirm the prompt. The result is
`Hello, Ada!`. With no argument to `/wf`, Pi opens the workflow picker.
The progress panel disappears when the run ends. Ordinary workflows record
only their final report in the conversation. Scripts record their live turns
instead. Use `/wf-view` to inspect the steps of the latest run or `/wf-stop`
to stop an active workflow. During an exclusive Pi turn use Pi’s normal abort
control. If a multiline editor remains open, dismiss it in Pi. A late answer
cannot resume a stopped workflow.

### Check the integration

Run the following from the repository root with `out` and `PI_PACKAGE_DIR`
set as above. The last check starts the installed Pi CLI in a temporary RPC
session with the paired extension and a scripted provider. It exercises real
Pi dialogs, the session transcript, tool permissions, routing, cancellation
and session replacement without contacting a model service.

```sh
direnv exec . runghc -Wall -Werror -idsl/src dsl/ci/Authoring.hs
direnv exec . runghc -Wall -Werror -idsl/src -iengine/src engine/ci/Script.hs
direnv exec . node ext-pi/ci/script.test.mjs "$out"
```

[Dialogues in a live Pi session](doc/Pi-session.md) explains the distinction
between repeatable questions and fresh exchanges, the host assumptions and
the comparison with the reference extensions.

For an installed Pi configuration, commit the module and both registrations
together. Update the agent-cat pin in that configuration and rebuild it. The
next Pi session uses the new catalogue without `-e`.

For workflows that use models and panels, see `workflow/Review.hs` and
`workflow/Harden.hs`. The Lean definitions and laws are under `model/Agentic/`.
