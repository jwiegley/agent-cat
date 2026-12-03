# ext-pi

This directory is the Pi extension, the only front end of agent-cat. `run.ts`
and `view.ts` import nothing from Pi, so the tests run them directly. The
extension holds the state of a run in memory, and the record that it writes
under the Pi agent directory is never read back. Each question is served by a
new agent session, so that a reply depends on the question alone. Run
`ext-pi/ci/check.sh` after a change.
