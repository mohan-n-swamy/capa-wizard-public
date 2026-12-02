# Low-Level Design (LLD) & Operations Runbook — CAPA Wizard — AI-Guided 5-Whys Root-Cause Analysis & Lean Quality Coach

This document defines the module responsibilities, environment contract, and operational procedures for `capa-wizard-public`.

## 1. Module and File Inventory

| Path | Responsibility |
|---|---|
| `api/src/ai/` | Prompt templates and evaluators for hints, Socratic challenges, Fishbone generation, and CAPA scoring |
| `api/src/routes/ & services/` | Express endpoints for CAPA lifecycle, multi-branch 5-Whys, categories, archive, and voice transcription |
| `web/` | React guided wizard UI with visual Fishbone & branching 5-Whys editor |
| `bin/capa-demo.mjs` | Zero-credential CLI demo illustrating shallow-blame rejection vs poka-yoke acceptance |
| `api/src/__tests__/` | 19 Vitest unit and route integration test suites |

## 2. Environment Variable Contract

| Variable | Default / Example | Required | Description |
|---|---|---|---|
| `PORT` | `3005` | Yes | Express API port |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/capa_wizard` | Yes | PostgreSQL database URL |
| `JWT_SECRET` | `replace_me` | Yes | Session signing secret |
| `ANTHROPIC_API_KEY` | `sk-ant-...` | Yes | LLM API key powering Socratic 5-Whys coaching and Fishbone synthesis |
| `WHISPER_MODEL` | `Xenova/whisper-tiny.en` | Yes | Local HuggingFace/Xenova speech-to-text model identifier |

## 3. Extension Recipe

1. Customize seed incident categories in `api/src/db/seed.ts` for your domain (e.g., SRE outages, warehouse logistics, clinical ops, manufacturing).
2. Adjust Socratic strictness and rubric examples in `api/src/ai/challenge-prompts.ts` and `evaluation-prompts.ts`.
3. Run `cd api && npm test` to ensure all 19 test suites pass after customizing prompts.

## 4. Operations Runbook

### 1. Run all 19 Vitest suites

```bash
cd api && npm test
```

### 2. Run database migrations & seed categories

```bash
cd api && npm run migrate && npm run seed
```

### 3. Test Lean shallow-fix gate from CLI

```bash
node bin/capa-demo.mjs
```
