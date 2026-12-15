# Write a Haskell workflow for Pi

Pi runs workflows from the catalogue compiled into `agent-cat`. Add a Haskell
module, register it in the catalogue, and build the paired engine and Pi
extension.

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

The Haskell input is a read-only routing snapshot, not access to the live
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
The progress panel disappears when the run ends. Only the final report enters
the conversation. Use `/wf-view` to inspect the steps of the latest run in this
session, or `/wf-stop` to stop an active run.

For an installed Pi configuration, commit the module and both registrations
together. Update the agent-cat pin in that configuration and rebuild it. The
next Pi session uses the new catalogue without `-e`.

For workflows that use models and panels, see `workflow/Review.hs` and
`workflow/Harden.hs`. The Lean definitions and laws are under `model/Agentic/`.
