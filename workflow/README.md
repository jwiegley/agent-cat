# workflow

This directory holds the workflows that the engine can run, and their
catalogue.

| Module | Workflow |
|---|---|
| `Hello` | Name a subject, greet it, and say the greeting. |
| `Harden` | Draft a patch, review it by a panel of three under a bounded revision, and apply it on consent. |
| `Review` | Review the uncommitted change of the project, check the report, and save it on consent. |

`Catalogue.hs` gives each workflow a name, a summary, and a function from the
argument text of `/wf` to a `Workflow Text`. The text that a workflow returns is
the result of the run.
