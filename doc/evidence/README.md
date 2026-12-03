# Evidence of runs in Pi

These files record runs of the three catalogue workflows in Pi 1.7.0 on 2 and
3 December 2026. Each run worked on an uncommitted change to a small Python
file, and a local model served every agent.

| File | Content |
|---|---|
| `review-run.jsonl` | Every event of a `review` run in which the critic approved the first report and the owner declined to save it. |
| `review-run-revised.jsonl` | Every event of an earlier `review` run in which the critic objected three times, the revision ended unsettled, the owner consented, and a tool wrote `REVIEW.md`. |
| `review-screens.txt` | The Pi screen at four moments of the `review` runs: the widget during the run, the inspector on a running step, the inspector on a decision step, and the end of the run. |
| `harden-run.jsonl` | Every event of a `harden` run in which the panel objected twice, the third patch was approved by all three reviewers, the owner consented, and a tool applied the patch. |
| `harden-run-stopped.jsonl` | The events of a `harden` run that `/wf-stop` ended while the first panel was at work. The engine was stopped, so the log has no final event. |
| `hello-run.jsonl` | Every event of a `hello` run. |

The earlier `review` run showed that an agent that has used its tools explains
what it found before it gives a verdict, and the engine read the explanation as
an objection. The rendered question now ends with a line that says a program
reads the final message, and the later runs show the verdict read as an
approval.
