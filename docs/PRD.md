# Product Requirements Document — CAPA Wizard — AI-Guided 5-Whys Root-Cause Analysis & Lean Quality Coach

A full-stack AI-guided Root-Cause Analysis (RCA), 6M Fishbone, and Corrective & Preventive Action (CAPA) platform (TypeScript, Express, React, PostgreSQL) featuring local Whisper voice intake, multi-branch 5-Whys trees, and a Socratic Lean quality coach that blocks shallow 'human error / retrain staff' fixes.

## 1. Problem

Most postmortems and CAPA trackers fail because busy teams stop two 'Whys' too early, blame an individual's attention, prescribe 'retraining', and watch the exact same outage or field defect recur three weeks later. `capa-wizard-public` guides operators step-by-step from raw incident intake through Fishbone hypothesis generation, multi-branch 5-Whys, systemic poka-yoke actions, and effectiveness verification.

## 2. Users and Jobs-to-be-Done

| Persona | Job-to-be-Done |
|---|---|
| Operations / Manufacturing / Clinical Quality Lead | Ensure every P0/P1 incident produces a genuine systemic preventive mechanism rather than 'retrain team' theater. |
| Shift Supervisor / On-Call Lead | Dictate an incident by voice in 60 seconds and get guided Socratic prompts to uncover the true process gap. |
| Engineering / VoC Platform Owner | Trigger structured CAPA investigations automatically via REST API from `voc-control-tower-public` or incident alerts. |

## 3. Core Capabilities

- Five-phase state engine (`api/src/`) guiding Problem Definition -> 6M Fishbone -> Multi-Branch 5-Whys -> Systemic CAPA -> Effectiveness Sign-off.
- Socratic AI Challenge & Evaluation prompts (`api/src/ai/`) rejecting circular reasoning, skipped causal steps, and person-blame.
- On-server voice transcription via `@xenova/transformers` so supervisors can speak answers on mobile or shop floors.
- 19 automated Vitest suites (`api/src/__tests__/`) testing Fishbone generation, 5-Whys branching, phase gating, and evaluation logic.

## 4. Configurable Inputs

Adopters configure the system for their own organization without editing core application logic:

| Variable | Default / Example | Purpose |
|---|---|---|
| `PORT` | `3005` | Express API port |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/capa_wizard` | PostgreSQL database URL |
| `JWT_SECRET` | `replace_me` | Session signing secret |
| `ANTHROPIC_API_KEY` | `sk-ant-...` | LLM API key powering Socratic 5-Whys coaching and Fishbone synthesis |
| `WHISPER_MODEL` | `Xenova/whisper-tiny.en` | Local HuggingFace/Xenova speech-to-text model identifier |

## 5. Phasing and Stability Exit Criteria

1. **Phase 1 (Local Synthetic Run):** Clone the repository, copy `.env.example` to `.env`, and run the quickstart commands against synthetic seed data. Exit criterion: smoke checks pass with zero external credentials.
2. **Phase 2 (Read-Only Shadow Wiring):** Connect read-only credentials or webhook listeners in shadow/dry-run mode. Exit criterion: 100 consecutive events or queries reconcile cleanly against source records.
3. **Phase 3 (Production Cutover):** Enable live writes, alerts, or routing behind bounded retry and idempotency guards.

## 6. Non-Goals

- Shipping organization-specific business rules hardcoded in application source.
- Storing credentials, personal customer records, or tenant URLs inside version control.
- Replacing deterministic validation or arithmetic with unconstrained model prompts.
