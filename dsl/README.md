# dsl

`dsl/src` is the authoring library of agent-cat. A workflow module imports
`Agentic`, which exports the four modules below.

| Module | Content |
|---|---|
| `Agentic.Workflow` | Parties, questions, groups of questions, the `Workflow` monad, and the observations `run` and `trace`. |
| `Agentic.Answer` | The trusted base: verdicts, the readers of a reply, the deciders, and the fence. |
| `Agentic.Schema` | The structure of a JSON answer and its membership test. |
| `Agentic.Prompt` | The `[prompt|...|]` quoter and the `Says` class of values that a hole may name. |

`Workflow a` realizes the Lean dialogue `Dlg A`. The library does not realize
the Lean `Plan` representation or its checker, so it has no static analysis of
a workflow. The manual lists every name of the surface.
