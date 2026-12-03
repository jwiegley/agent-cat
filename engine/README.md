# engine

`engine/src/Agentic/Engine.hs` interprets a workflow against a host that
answers questions. `engine/app/Main.hs` is the executable `agent-cat`.

```sh
agent-cat list                    # the catalogue, as one JSON array
agent-cat run NAME [ARGUMENT]     # run one workflow as a stream of JSON lines
```

The engine writes one JSON event on each line of its standard output, and it
reads one JSON reply on each line of its standard input. `doc/design.md` and
the manual state the events and the replies. `bin/agent-cat` builds the engine
of a checkout when its sources changed, and then runs it.
