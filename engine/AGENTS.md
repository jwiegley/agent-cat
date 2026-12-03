# engine

This directory is the interpreter and its executable. The state of a run is the
step counter and the answer table, both in memory. The engine writes no file.
The answer table follows `execRequest` of
`model/Agentic/Core/AnnotatedExec.lean`: an effect is always put, and it empties
the table. The engine never records an answer that nobody gave. A change to the
events or the replies is a change to the protocol, and `ext-pi/src/run.ts` and
the manual change with it.
