# Evidence of a run in Pi

These files record two runs of the `review` workflow in Pi 1.7.0 on 2 December
2026. Each run reviewed an uncommitted change to a small Python file, and a
local model served every agent.

| File | Content |
|---|---|
| `review-run.jsonl` | Every event of a run in which the critic approved the first report and the owner declined to save it. |
| `review-run-revised.jsonl` | Every event of an earlier run in which the critic objected three times, the revision ended unsettled, the owner consented, and a tool wrote `REVIEW.md`. |
| `review-screens.txt` | The Pi screen at four moments: the widget during the run, the inspector on a running step, the inspector on a decision step, and the end of the run. |

The earlier run showed that an agent that has used its tools explains what it
found before it gives a verdict, and the engine read the explanation as an
objection. The rendered question now ends with a line that says a program reads
the final message, and the later run shows the verdict read as an approval.
