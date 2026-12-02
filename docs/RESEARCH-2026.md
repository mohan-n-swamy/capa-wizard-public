# 2026 Quality Management (QMS) & AI-Guided 5-Whys CAPA Research

Enterprise QMS suites (MasterControl, TrackWise, Greenlight Guru) act as passive compliance form-fillers: they store PDF signatures for ISO 9001 / 21 CFR Part 820 audits, but happily accept `"Root Cause: Human error; Corrective Action: Retrained operator"` — the single weakest intervention on the hierarchy of controls.

`capa-wizard-public` brings **Toyota-style Socratic Lean coaching** into an open-source web + API workflow:
1. **Active Challenge Prompts (`api/src/ai/challenge-prompts.ts`):** Evaluates each `Why -> Because` link for causal sufficiency and flags person-blame or symptom restatements before advancing phases.
2. **Multi-Branch Ishikawa + 5-Whys:** Real incidents rarely have a single linear cause; supervisors select active bones from a 6M Fishbone diagram and drill down parallel 5-Why branches.
3. **Privacy-Preserving Local Voice Intake:** Uses `@xenova/transformers` Whisper locally so operations managers can dictate incidents hands-free without third-party audio retention.
