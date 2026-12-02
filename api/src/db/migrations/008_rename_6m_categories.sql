-- Rename standard_6m codes and display names for existing fishbone_categories rows
-- Migrates from manufacturing 6M terminology to services/ops terminology
-- Run this once on the production database after deploying the code change.

-- Safety check: show affected rows before updating
-- SELECT standard_6m, name, COUNT(*) FROM fishbone_categories
--   WHERE standard_6m::text IN ('MAN','MACHINE','METHOD','MATERIAL','MEASUREMENT','ENVIRONMENT')
--   GROUP BY standard_6m, name ORDER BY standard_6m;

-- Step 1: Add new enum values to the fishbone_6m type
ALTER TYPE fishbone_6m ADD VALUE IF NOT EXISTS 'PEOPLE';
ALTER TYPE fishbone_6m ADD VALUE IF NOT EXISTS 'EQUIPMENT';
ALTER TYPE fishbone_6m ADD VALUE IF NOT EXISTS 'PROCESS';
ALTER TYPE fishbone_6m ADD VALUE IF NOT EXISTS 'MATERIALS';
-- 'MEASUREMENT' already exists — no change needed
ALTER TYPE fishbone_6m ADD VALUE IF NOT EXISTS 'POLICY';

-- Step 2: Migrate existing rows to new codes and names
-- (Must be done before removing old enum values)
UPDATE fishbone_categories SET
  standard_6m = CASE standard_6m::text
    WHEN 'MAN'         THEN 'PEOPLE'
    WHEN 'MACHINE'     THEN 'EQUIPMENT'
    WHEN 'METHOD'      THEN 'PROCESS'
    WHEN 'MATERIAL'    THEN 'MATERIALS'
    WHEN 'MEASUREMENT' THEN 'MEASUREMENT'  -- code unchanged
    WHEN 'ENVIRONMENT' THEN 'POLICY'
    ELSE standard_6m::text
  END::fishbone_6m,
  name = CASE standard_6m::text
    WHEN 'MAN'         THEN 'People'
    WHEN 'MACHINE'     THEN 'Equipment / Product / Systems'
    WHEN 'METHOD'      THEN 'Process / Method'
    WHEN 'MATERIAL'    THEN 'Materials / Inputs'
    WHEN 'MEASUREMENT' THEN 'Measurement & Monitoring'
    WHEN 'ENVIRONMENT' THEN 'Policy & Governance'
    ELSE name
  END
WHERE standard_6m::text IN ('MAN', 'MACHINE', 'METHOD', 'MATERIAL', 'MEASUREMENT', 'ENVIRONMENT');

-- Note: PostgreSQL does not support DROP VALUE on enums.
-- Old values (MAN, MACHINE, METHOD, MATERIAL, ENVIRONMENT) will remain in the type
-- but will no longer be used. This is safe — unused enum values cause no issues.
