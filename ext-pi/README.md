# ext-pi

`ext-pi` is the Pi extension that runs agent-cat workflows. It starts the
engine as a subprocess, serves each question of the run, and shows every step.

## Start

Start `pi` in the project where the workflow should run. A Pi configuration
that includes this extension loads it at startup. For a checkout with no
installed copy, use `pi -e /path/to/agent-cat/ext-pi/src/index.ts`.

The extension runs `bin/agent-cat` relative to the package root. In a Nix
build this is the compiled engine. In a checkout it is a launcher that builds
the engine as needed. Set `AGENT_CAT` to an absolute executable path to use a
different catalogue with the same extension.

## Commands

| Command | Action |
|---|---|
| `/wf [NAME [ARGUMENT]]` | Start a workflow. Without a name it offers the catalogue. |
| `/wf-view` | Open the inspector on the latest run. |
| `/wf-stop` | Stop the running workflow. |

## How a question is served

| Party | Service |
|---|---|
| model | A new agent session with the tools `read`, `grep`, `find`, `ls`, and `bash`. |
| tool | A new agent session with those tools and `edit` and `write`. |
| person | A Pi dialogue chosen by the kind of the answer. |
| command | The command, run in the project directory with the prompt on its standard input. |

A question that names a model is served by that Pi model. The name is a
`provider/id` pair, a bare model id, or an alias. The optional file
`~/.pi/agent/agent-cat.json` holds the aliases.

```json
{ "models": { "deep": "openai-codex-j/gpt-6.2-sol" } }
```

A name that matches no model is served by the model of the conversation, as is
a question that names none. The mode axis of a question selects the thinking
level.

## What the operator sees

A widget above the editor shows the workflow, its elapsed time, the latest
note, and the latest steps. Each finished step is appended to the conversation
as an entry that expands to its full prompt and response. The inspector shows
the list of steps beside the selected step, with its prompt, the tool calls of
its agent, its response, and the answer that the engine read. The result of the
run is sent to the conversation as a message. Every event of a run is also
written to `~/.pi/agent/agent-cat/runs/`.

## Sources

| File | Content |
|---|---|
| `src/run.ts` | The state of a run, as a fold of the events of the engine. |
| `src/drive.ts` | The engine process and the replies to its questions. |
| `src/host.ts` | The service of one question by the kind of its party. |
| `src/view.ts` | The text of the widget, the step entries, and the report. |
| `src/inspector.ts` | The inspector. |
| `src/index.ts` | The commands and the wiring. |

`ext-pi/ci/check.sh` checks the types against the installed Pi and runs the
tests.
