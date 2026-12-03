# Getting started

This guide takes a new checkout to a first workflow run inside Pi. It assumes
that Nix, direnv, and the Pi coding agent are installed.

## 1. Prepare the checkout

The checkout tracks no `.envrc`. Write one in the root, and allow it once.

```sh
cd /path/to/agent-cat
echo 'use flake' > .envrc
direnv allow .
```

Build the engine and run its tests.

```sh
bisim/ci/tier0.sh
```

The last lines report that the corpus entries agree and that the engine test
holds. The launcher `bin/agent-cat` now prints the catalogue.

```sh
bin/agent-cat list
```

## 2. Start Pi with the extension

If the Pi configuration includes agent-cat, start `pi` in the project directory
and type `/wf`. Load the extension only once so its commands have their usual
names. To try a checkout when no copy is installed, start Pi as follows:

```sh
cd /path/to/project
pi -e /path/to/agent-cat/ext-pi/src/index.ts
```

To try a checkout's workflows with an already installed extension, use
`AGENT_CAT=/path/to/agent-cat/bin/agent-cat pi` instead.

## 3. Run a workflow

Type `/wf` to choose from the catalogue, or name a workflow directly.

```text
/wf hello
```

A widget appears above the editor. It shows the workflow, the elapsed time, and
one line for each step, with the party, the kind of the answer, and the answer
itself. A step that runs shows what its agent is doing. When the run ends, its
result appears in the conversation.

`/wf review` is the larger example. It reads the uncommitted change of the
project, puts three reviewers to work at the same time, has an editor write one
report, has a critic check the report under a bounded revision, and then asks
whether the report should be saved as `REVIEW.md`.

## 4. Inspect a run

Type `/wf-view` during a run or after it. The inspector shows the steps on the
left and the selected step on the right. The right side holds the full prompt,
the tool calls of the agent, the response, and the answer that the engine read
from the response.

| Key | Action |
|---|---|
| Up, Down | Select another step. |
| Page Up, Page Down, `j`, `k` | Scroll the selected step. |
| `f` | Follow the latest step again. |
| `q`, Escape | Close the inspector. |

Each finished step is also an entry of the conversation, which expands to the
same detail. `/wf-stop` stops a run.

## 5. Choose the models

A question that names no model is served by the model of the conversation. A
workflow names a model with `servedBy`, and the name is a `provider/id` pair, a
bare model id, or an alias. The file `~/.pi/agent/agent-cat.json` holds the
aliases.

```json
{ "models": { "deep": "openai-codex-j/gpt-6.2-sol" } }
```

## 6. Write a workflow

Add a module under `workflow/`, list it in `agentic.cabal`, and add an entry to
`workflow/Catalogue.hs`.

```haskell
{-# LANGUAGE OverloadedStrings #-}
{-# LANGUAGE QuasiQuotes #-}

module Summarize (summarize) where

import Agentic

summarize :: Text -> Workflow Text
summarize topic = do
  notes <- ask (text (model "reader") [prompt|
    Read this project and list what it says about:
    {topic}|])
  ok <- ask (flag (model "judge") [prompt|
    Do these notes answer the question?
    {notes}|])
  if ok
    then pure notes
    else ask (text (model "reader") [prompt|
      Improve these notes, and reply with the improved notes only.
      {notes}|])
```

For this example, save the module as `workflow/Summarize.hs` and list
`Summarize` under `exposed-modules` in `agentic.cabal`. Import
`Summarize (summarize)` in `workflow/Catalogue.hs` and add this element to
`catalogue`:

```haskell
Entry "summarize" "Summarize a topic in this project." "topic" summarize
```

Run `bin/agent-cat list` from the checkout to build and check the catalogue.
With the checkout launcher selected, `/wf` offers `summarize` on its next
invocation. `/wf summarize parsing` passes `parsing` to the workflow.

To deliver the catalogue through Nix, commit the module, its Cabal entry, and
its catalogue entry together. `nix build .#agent-cat` produces both
`result/bin/agent-cat` and `result/ext-pi/src/index.ts`. Publish the revision,
update the agent-cat pin in the consuming Pi configuration, and rebuild it.
After activation, a new Pi session uses that catalogue without a checkout.
