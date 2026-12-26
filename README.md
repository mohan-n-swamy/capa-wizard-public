# CAPA Wizard — AI-Guided 5-Whys Root-Cause Analysis & Lean Quality Coach

[![Start](https://github.com/mohan-n-swamy/capa-wizard-public/actions/workflows/start.yml/badge.svg)](https://github.com/mohan-n-swamy/capa-wizard-public/actions/workflows/start.yml)

A full-stack AI-guided Root-Cause Analysis (RCA), 6M Fishbone, and Corrective & Preventive Action (CAPA) platform (TypeScript, Express, React, PostgreSQL) featuring local Whisper voice intake, multi-branch 5-Whys trees, and a Socratic Lean quality coach that blocks shallow 'human error / retrain staff' fixes.

![CAPA Wizard — AI-Guided 5-Whys Root-Cause Analysis & Lean Quality Coach Overview](docs/screens/overview.png)

![Workflow & Execution Surface](docs/screens/workflow.png)

## Why This Exists

Most postmortems and CAPA trackers fail because busy teams stop two 'Whys' too early, blame an individual's attention, prescribe 'retraining', and watch the exact same outage or field defect recur three weeks later. `capa-wizard-public` guides operators step-by-step from raw incident intake through Fishbone hypothesis generation, multi-branch 5-Whys, systemic poka-yoke actions, and effectiveness verification.

## Key Capabilities

- Five-phase state engine (`api/src/`) guiding Problem Definition -> 6M Fishbone -> Multi-Branch 5-Whys -> Systemic CAPA -> Effectiveness Sign-off.
- Socratic AI Challenge & Evaluation prompts (`api/src/ai/`) rejecting circular reasoning, skipped causal steps, and person-blame.
- On-server voice transcription via `@xenova/transformers` so supervisors can speak answers on mobile or shop floors.
- 19 automated Vitest suites (`api/src/__tests__/`) testing Fishbone generation, 5-Whys branching, phase gating, and evaluation logic.

## Quickstart

```bash
git clone https://github.com/mohan-n-swamy/capa-wizard-public.git && cd capa-wizard-public && make start
```

When it works, you see the Lean shallow-fix rejection JSON from `bin/capa-demo.mjs` followed by `97 passed` API Vitest tests in `api/`.

Prerequisites: Node.js 20+, `npm`, `make`.

Next:
- From the repository root (where `.env` lives), start PostgreSQL and the API container: `docker compose up -d db api` (`docker-compose.yml` also declares `frontend` and `stt` build contexts `./frontend` and `./stt`, which are not included in this repository).
- Or run database migrations and the API locally against PostgreSQL: `cd api && npm run migrate && npm run dev`.

## Configure for Your Organization

Set your inputs in `.env` (see `.env.example` for every option):

| Variable | Example | Purpose |
|---|---|---|
| `PORT` | `3005` | Express API port |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/capa_wizard` | PostgreSQL database URL |
| `JWT_SECRET` | `replace_me` | Session signing secret |
| `ANTHROPIC_API_KEY` | `sk-ant-...` | LLM API key powering Socratic 5-Whys coaching and Fishbone synthesis |
| `WHISPER_MODEL` | `Xenova/whisper-tiny.en` | Local HuggingFace/Xenova speech-to-text model identifier |

## Adaptation Steps

1. Customize seed incident categories in `api/src/db/seed.ts` for your domain (e.g., SRE outages, warehouse logistics, clinical ops, manufacturing).
2. Adjust Socratic strictness and rubric examples in `api/src/ai/challenge-prompts.ts` and `evaluation-prompts.ts`.
3. Run `cd api && npm test` to ensure all 19 test suites pass after customizing prompts.

## Documentation & AI Agent Discovery

- **[AI-README.md](AI-README.md)** — Machine-readable capabilities, required inputs, and adaptation playbook for Claude Code, Codex, Cursor, and AI agents.
- **Live Web & AI Index Page:** `https://mohan-n-swamy.github.io/repos/capa-wizard-public/`
- **[llms.txt](llms.txt)** & **[llms-full.txt](llms-full.txt)** — Structured `llmstxt.org` index and single-file complete specification corpus.
- **[ai-manifest.json](ai-manifest.json)** & **[.well-known/agent.json](.well-known/agent.json)** — Schema.org `SoftwareSourceCode` & Agent Card JSON metadata.
- **[AGENTS.md](AGENTS.md)** — Repository commands and invariants for coding agents.
- **[Product Requirements (PRD)](docs/PRD.md)** — Personas, jobs-to-be-done, inputs, and phasing.
- **[Working-Backwards PR-FAQ](docs/PR-FAQ.md)** — Press release, adopter FAQ, and engineering FAQ.
- **[High-Level Design (HLD)](docs/HLD.md)** — Mermaid architecture diagram, decisions, and scaling boundaries.
- **[Low-Level Design & Runbook (LLD)](docs/LLD.md)** — Module map, `.env` contract, and operational runbook.
- **[2026 Research & Landscape Notes](docs/RESEARCH-2026.md)** — Ecosystem comparison, standards alignment, and modernization decisions.

## Search Keywords

`capa`, `root-cause-analysis`, `five-whys`, `quality-management`, `incident-management`, `continuous-improvement`, `lean-operations`, `typescript`, `ai-agents`, `open-source`

## License

MIT — see [LICENSE](LICENSE).
