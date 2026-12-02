# High-Level Design (HLD) — CAPA Wizard — AI-Guided 5-Whys Root-Cause Analysis & Lean Quality Coach

A full-stack AI-guided Root-Cause Analysis (RCA), 6M Fishbone, and Corrective & Preventive Action (CAPA) platform (TypeScript, Express, React, PostgreSQL) featuring local Whisper voice intake, multi-branch 5-Whys trees, and a Socratic Lean quality coach that blocks shallow 'human error / retrain staff' fixes.

## 1. System Topology

```mermaid
flowchart LR
    Intake["Voice / Text Incident"] --> Problem["Phase 1: Scoped Problem"]
    Problem --> Fishbone["Phase 2: 6M Fishbone Hypotheses"]
    Fishbone --> Why["Phase 3: Multi-Branch 5-Whys"]
    Why --> Coach{"Lean Coach Gate"}
    Coach -->|"Blames human / shallow"| Why
    Coach -->|"Systemic mechanism"| CAPA["Phase 4-5: CAPA & Effectiveness Check"]
```

## 2. Architectural Decisions and Rejected Alternatives

| Decision | Why It Holds | Rejected Alternative |
|---|---|---|
| Hard phase engine + Socratic challenge gate | Prevents users from jumping straight from an incident title to a pre-conceived 'retrain staff' action. | Unstructured single-page postmortem Markdown templates |
| Multi-branch 5-Whys data model | Captures compound failures (e.g., missing software validation AND ambiguous SOP) without forcing a fake single chain. | Flat 5-row form (`why1..why5` columns) |
| Local `@xenova/transformers` audio transcription | Eliminates external audio API setup and keeps sensitive internal incident recordings on-host. | Mandatory third-party cloud speech APIs |

## 3. Data Flow and Failure Boundaries

1. **Configuration Boundary:** Startup validates `.env` variables and declarative config schemas before accepting traffic or running scheduled jobs.
2. **Adapter Boundary:** External services (databases, chat channels, HRMS, warehouses, or LLM providers) sit behind explicit adapter modules so failures stay isolated and testable with local mocks.
3. **Observability and Audit:** State transitions and job executions emit structured logs and deterministic status records rather than mutating state silently.

## 4. Scaling Notes

- **1x to 10x load:** Single-node Docker Compose or process supervisor handles standard team workloads with indexed database queries and bounded worker concurrency.
- **First bottleneck at 10x+:** High-frequency webhook or batch ingestion queues; mitigate by separating the stateless HTTP receiver from background worker processes sharing Redis or PostgreSQL locks.
