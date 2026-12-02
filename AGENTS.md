# AGENTS.md — CAPA Wizard — AI-Guided 5-Whys Root-Cause Analysis & Lean Quality Coach

Read this file first before modifying `capa-wizard-public`.

## Purpose

A full-stack AI-guided Root-Cause Analysis (RCA), 6M Fishbone, and Corrective & Preventive Action (CAPA) platform (TypeScript, Express, React, PostgreSQL) featuring local Whisper voice intake, multi-branch 5-Whys trees, and a Socratic Lean quality coach that blocks shallow 'human error / retrain staff' fixes.

## Commands

```bash
node bin/capa-demo.mjs                  # run zero-credential Lean shallow-fix rejection demo
cd api && npm install && npm test       # run all 19 Vitest RCA, Fishbone & phase-engine suites
docker compose up -d                    # start PostgreSQL + API + React CAPA Wizard UI
```

## Module Map

  - `api/src/ai/`: Prompt templates and evaluators for hints, Socratic challenges, Fishbone generation, and CAPA scoring
  - `api/src/routes/ & services/`: Express endpoints for CAPA lifecycle, multi-branch 5-Whys, categories, archive, and voice transcription
  - `web/`: React guided wizard UI with visual Fishbone & branching 5-Whys editor
  - `bin/capa-demo.mjs`: Zero-credential CLI demo illustrating shallow-blame rejection vs poka-yoke acceptance
  - `api/src/__tests__/`: 19 Vitest unit and route integration test suites

## Invariants

1. Keep all organization names, credentials, domains, and thresholds in `.env` or external config files. Never hardcode company names, host IPs, or secrets in source files.
2. Deterministic business logic belongs in code and lookup tables, not inside LLM prompts.
3. Update `docs/HLD.md`, `docs/LLD.md`, and `.env.example` in the same commit whenever an interface or environment variable changes.
4. Run the repository smoke check and secret scan before opening a pull request.
