# DOCTRINE Baseline — Inherited / Upstream Exceptions

Recorded on 2026-12-01 during clean-room open-source generalization (`oss-publish`).
All secrets/credentials were verified clean via `gitleaks detect --no-git` and `leak-gate.py`.
Remaining static `doctrine-check.sh` hits below come from inherited upstream test fixtures or legacy migration schemas:

```text
BLOCK  E1     text-typed state column (states are numeric codes + alias table):
         api/src/db/migrations/004_embeddings.sql:27:  status TEXT DEFAULT 'pending', -- pending, processing, completed, failed
BLOCK  E16    random-UUID primary key; ~/.agents/golden-rules/2-engineering-and-code.md: use ordered/integer ids; Mohan may record an exception in DOCTRINE.md and commit --no-verify:
         api/src/db/migrate.ts:37:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:48:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:83:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:93:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:105:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:116:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:128:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:137:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:150:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:163:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:182:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:193:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:204:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrate.ts:214:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrations/004_embeddings.sql:12:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrations/004_embeddings.sql:24:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrations/005_collaboration.sql:8:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrations/005_collaboration.sql:23:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         api/src/db/migrations/001_auth.sql:8:  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
```
