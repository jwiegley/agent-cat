# engine

This directory is the interpreter and its executable. The state of a run is the
step counter and the answer table, both in memory. The engine writes no file.
The answer table follows `execRequest` of
`model/Agentic/Core/AnnotatedExec.lean`: an effect is always put, and it empties
the table. Live exchanges follow `model/Agentic/Core/Script.lean`. They run singly,
never reuse an answer and invalidate the ordinary answer table.
The engine never records an answer that nobody gave. A change to the
events or replies must be reflected in `ext-pi/src/drive.ts` and
`ext-pi/src/run.ts`.
