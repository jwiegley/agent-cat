# Research records

This directory holds the design records and research dossiers behind
agent-cat. They are records of how a decision arose, and they are not revised
to match the present. Several of them carry a dated banner that says which
parts a later decision overtook. Current behavior is governed by the source,
the tests, the root `README.md`, and the Texinfo manual in
`../agent-cat.texi`.

## The current design

| Record | What it is |
|---|---|
| `reduction-plan.md` | The record of the reduction of December 2026 to a workflow engine for the Pi extension: the baseline, what was kept, what was deleted, and the order of the work. `../design.md` states the architecture that resulted, and it overtakes the records below where they describe the execution side. |
| `connection.md` | The design of record for the connection between the Haskell implementation and the Lean model. It explains why the project chose reimplementation with conformance testing over extraction, a foreign-function interface, or a subprocess oracle, and it defines the boundary, the request schema, and the corpus that followed. |
| `request-intent-representation.md` | The ruling that places execution intent in the executable `Plan` as `Request = Q × Intent`. It gives the erasing denotation, the operational policies, the alternatives, and the evidence ceilings. |
| `isaac-workflows.md` | How the incite workflows were read, priced, and ported into the authoring surface, and the decisions D1 through D8 that shaped its vocabulary. |
| `dslate-design/` | The implementation designs for those decisions. They cover functions and inputs, text panels and deciders, the revising redesign, and receipts with fail-over. |
| [decision-models.md](decision-models.md) | The 2026-11-17 record of the decision-model APIs behind the `decide` verb: TypeSafe System One, the OpenRouter and OpenAI Decisions APIs, the other hosted models, the local runners, the common contract, and the details that no primary source confirmed. |
| `source-aware-workflow-inputs.md` | The approved design for command-tail and standard-input workflow inputs, descriptor version 2, and the control file descriptor. |
| `pi-workflow-extension.md` | The design of the Pi extension as the control plane of agent-cat. It gives the capability matrix, the options that were considered, the machine protocol, and the delivered roadmap. |
| [workflow-manager.md](workflow-manager.md) | The proposed remote single-user manager, with a source inventory, exact approval and ownership model, REST and SSE contracts, security boundaries, client migration, and verification obligations. |
| [workflow-manager-implementation-plan.md](workflow-manager-implementation-plan.md) | The implementation plan for the approved manager design, with dependency-ordered work packages, source boundaries, acceptance scenarios, migration stages, and release gates. |
| [workflow-manager-storage-amendment.md](workflow-manager-storage-amendment.md) | The operator's 2026-09-12 withdrawal of the unrun SQLite directory-replacement confinement experiment and guarantee, with the retained storage requirements and acceptance limits. |
| [workflow-manager-read-path-diagnosis-2026-10.md](workflow-manager-read-path-diagnosis-2026-10.md) | The 2026-10-03 diagnosis of the event read path under burst in `capacity-streams`, with the baseline, the busy records by site, the counts of revalidations, retries and lock waits, two measured experiments, and the decision for PG3. |
| [reviews/workflow-manager-phase-g-review-2026-10.md](reviews/workflow-manager-phase-g-review-2026-10.md) | The 2026-10-03 architecture, correctness and failure review of the Phase G candidate, with findings R1 to R4, the triage of the open lows and the fix list for the Integrator. |
| [actor-flow-amendment.md](actor-flow-amendment.md) | The operator's 2026-09-26 amendment that narrows the exclusion of a message broker to permit the in-process run and manager logs, with the six behavioral differences and the placement of increments 1 to 3. |
| [actor-flow-route-threat-model.md](actor-flow-route-threat-model.md) | The 2026-09-30 threat model and contract that begin actor-flow increment 2: the additive `/v1` route resources, their cursor, projection, route-class authorization and bounded reader, and the open decisions that wait for the operator's review. |
| `pal-subsumption/` | The plan, the routing design, the confer workflow design, and the parity matrix for workflow-native parity with the PAL MCP server, together with a live routing log. |
| `pal-vs-agent-cat.md` | The analysis on which the PAL-parity track rests. |
| `ai-config-workflows/pal-note.md` | The coordinator note for the architecture phase of that track. |
| `isaac-review/` | Read-only reviews of agent-functor and incite, the two projects that this repository acknowledges. |

## The re-derivation

| Record | What it is |
|---|---|
| `rederive-meaning-first.md`, `rederive-algebra-first.md`, `rederive-decontaminate.md` | Three independent re-derivations of the kernel. One of them was blinded from every existing repository. |
| `rederivation-kernel.md` | The synthesis of the three. |
| `contamination-ledger.md` | The file-and-line ledger of where the first calculus took its shape from the seed implementation. |
| `attack-simplicity.md`, `attack-adequacy.md`, `attack-realizability.md` | Three adversarial attacks on the re-derived kernel. The last one has compiled Lean probes under `attack-realizability-lean/`. |
| `profunctor-design.md` and `profunctor-design/` | A categorical frame, a Haskell evaluator design, a Lean-side study with compiled probes, and an attack. They examine what profunctors would give the formalization. |

## The superseded calculus

| Record | What it is |
|---|---|
| `denotational-design-rev2.md` | The exploratory denotational design of 2026-08-11, converted from HTML and superseded on 2026-08-26. |
| `term-calculus-walkthrough.md` | The walkthrough of the pre-rederivation `Term` calculus as it stood on 2026-08-12, converted from HTML and historical since 2026-08-20. |
| `term-algebra-results.md` | The permanent record of what the `Term` calculus proved, written from the live sources before their removal. Cite this page rather than the removed module names. |
| `dsl-proposal-A.md`, `dsl-proposal-B.md`, `dsl-chosen.md` | The two grammar proposals for the retired `.wf` language and the grammar that was chosen. |
| `reviews/2026-08-12-heavy-review.md` | The seven-pass review of the `Term` calculus and the mapping from its findings to tracker issues. |
