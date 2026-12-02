import { pool } from './pool';
import * as fs from 'fs';
import * as path from 'path';

// Phase 1: Inline schema for base tables (original monolithic approach).
// Phase 2: Numbered SQL files in migrations/ directory for incremental changes.
// Both phases are idempotent — safe to re-run on an existing database.
//
// Enum creation uses bare CREATE TYPE (no IF NOT EXISTS in PostgreSQL),
// so duplicate errors are caught and ignored in the migrate() function.

const SCHEMA = `
-- Enums
CREATE TYPE capa_status AS ENUM (
  'DRAFT', 'GATHERING_FACTS', 'FISHBONE', 'FIVE_WHYS', 'DESIGNING_ACTIONS',
  'IN_REVIEW', 'TRACKING', 'MEASURING_IMPACT',
  'CLOSED_EFFECTIVE', 'CLOSED_FOLLOWUP'
);

CREATE TYPE capa_phase AS ENUM (
  'INITIATION', 'FACTS_IMPACT', 'FACTS_INCIDENT', 'FISHBONE', 'FIVE_WHY',
  'ACTIONS', 'REVIEW', 'TRACKING', 'IMPACT_ANALYSIS', 'CLOSURE'
);

CREATE TYPE action_type AS ENUM ('DETECTION', 'PREVENTION');
CREATE TYPE action_status AS ENUM ('OPEN', 'IN_PROGRESS', 'BLOCKED', 'CLOSED', 'ESCALATED');
CREATE TYPE message_role AS ENUM ('AI', 'USER');
CREATE TYPE depth_assessment AS ENUM ('SURFACE', 'OPERATIONAL', 'SYSTEMIC');
CREATE TYPE why_chain_status AS ENUM ('IN_PROGRESS', 'COMPLETE', 'NEEDS_REWORK');
CREATE TYPE fishbone_6m AS ENUM ('PEOPLE', 'EQUIPMENT', 'PROCESS', 'MATERIALS', 'MEASUREMENT', 'POLICY');
CREATE TYPE failure_source AS ENUM ('AI_SUGGESTED', 'USER_ADDED');
CREATE TYPE user_role AS ENUM ('AUTHOR', 'OWNER', 'BAR_RAISER', 'ADMIN');
CREATE TYPE review_decision AS ENUM ('APPROVED', 'REJECTED', 'REWORK_REQUESTED');

-- Users (organization directory)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) UNIQUE NOT NULL,
  department VARCHAR(100),
  title VARCHAR(100),
  role user_role DEFAULT 'AUTHOR',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- CAPAs
CREATE TABLE IF NOT EXISTS capas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_number VARCHAR(30) UNIQUE NOT NULL,
  title VARCHAR(255),
  status capa_status DEFAULT 'DRAFT',
  current_phase capa_phase DEFAULT 'INITIATION',
  incident_date DATE,
  department VARCHAR(100),
  author_id UUID REFERENCES users(id),
  line_head_id UUID REFERENCES users(id),
  due_date DATE,

  -- Summary (written last)
  summary TEXT,

  -- Impact
  customers_affected INTEGER,
  duration_start TIMESTAMPTZ,
  duration_end TIMESTAMPTZ,
  detection_time TIMESTAMPTZ,
  monetary_impact DECIMAL(15,2),
  sla_breaches TEXT,
  other_impact TEXT,

  -- Root causes (extracted from 5-whys)
  root_causes JSONB DEFAULT '[]',

  -- Related items
  related_items JSONB DEFAULT '[]',

  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Timeline events
CREATE TABLE IF NOT EXISTS timeline_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  event_time TIMESTAMPTZ,
  description TEXT NOT NULL,
  sort_order INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Incident questions
CREATE TABLE IF NOT EXISTS incident_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  cluster VARCHAR(30) NOT NULL,  -- detection, diagnosis, containment, customer_rescue
  question TEXT NOT NULL,
  answer TEXT,
  is_action_generator BOOLEAN DEFAULT false,
  sort_order INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Conversation messages
CREATE TABLE IF NOT EXISTS conversation_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  role message_role NOT NULL,
  phase capa_phase,
  content TEXT NOT NULL,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Fishbone categories
CREATE TABLE IF NOT EXISTS fishbone_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  name VARCHAR(50) NOT NULL,
  standard_6m fishbone_6m NOT NULL,
  custom_label VARCHAR(100),
  owner_id UUID REFERENCES users(id),
  sort_order INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Failure points
CREATE TABLE IF NOT EXISTS failure_points (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID REFERENCES fishbone_categories(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  created_from failure_source DEFAULT 'USER_ADDED',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Five-why chains
CREATE TABLE IF NOT EXISTS five_why_chains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  failure_point_id UUID REFERENCES failure_points(id),
  category VARCHAR(50),
  owner_id UUID REFERENCES users(id),
  problem_statement TEXT NOT NULL,
  root_cause TEXT,
  status why_chain_status DEFAULT 'IN_PROGRESS',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Why entries (individual steps in a chain)
CREATE TABLE IF NOT EXISTS why_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chain_id UUID REFERENCES five_why_chains(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  question TEXT NOT NULL,
  answer TEXT,
  ai_pushback TEXT,
  revised_answer TEXT,
  depth_assessment depth_assessment DEFAULT 'SURFACE',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Action items
CREATE TABLE IF NOT EXISTS action_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  type action_type NOT NULL,
  owner_id UUID REFERENCES users(id),
  due_date DATE,
  closed_date DATE,
  status action_status DEFAULT 'OPEN',
  escalated_to_id UUID REFERENCES users(id),
  evidence_required TEXT,
  evidence_link TEXT,
  source_five_why_id UUID REFERENCES five_why_chains(id),
  external_task_id VARCHAR(100),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Bar raiser reviews
CREATE TABLE IF NOT EXISTS bar_raiser_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  reviewer_id UUID REFERENCES users(id),
  decision review_decision NOT NULL,
  comments TEXT,
  five_why_chain_id UUID REFERENCES five_why_chains(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Attachments
CREATE TABLE IF NOT EXISTS attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100),
  file_path TEXT NOT NULL,
  uploaded_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Closure signoffs
CREATE TABLE IF NOT EXISTS closure_signoffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  signer_id UUID REFERENCES users(id),
  role VARCHAR(50) NOT NULL,  -- capa_owner, team_lead, department_head
  signed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Impact analysis
CREATE TABLE IF NOT EXISTS impact_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capa_id UUID REFERENCES capas(id) ON DELETE CASCADE,
  metric_name VARCHAR(100) NOT NULL,
  before_value VARCHAR(100),
  after_value VARCHAR(100),
  pct_change DECIMAL(8,2),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- CAPA numbering sequence per department per year
CREATE TABLE IF NOT EXISTS capa_sequences (
  department VARCHAR(100) NOT NULL,
  year INTEGER NOT NULL,
  last_number INTEGER DEFAULT 0,
  PRIMARY KEY (department, year)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_capas_status ON capas(status);
CREATE INDEX IF NOT EXISTS idx_capas_department ON capas(department);
CREATE INDEX IF NOT EXISTS idx_capas_author ON capas(author_id);
CREATE INDEX IF NOT EXISTS idx_messages_capa ON conversation_messages(capa_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fishbone_capa ON fishbone_categories(capa_id);
CREATE INDEX IF NOT EXISTS idx_failure_points_cat ON failure_points(category_id);
CREATE INDEX IF NOT EXISTS idx_why_chains_capa ON five_why_chains(capa_id);
CREATE INDEX IF NOT EXISTS idx_why_entries_chain ON why_entries(chain_id, sequence);
CREATE INDEX IF NOT EXISTS idx_actions_capa ON action_items(capa_id);
CREATE INDEX IF NOT EXISTS idx_actions_owner ON action_items(owner_id, status);
CREATE INDEX IF NOT EXISTS idx_actions_due ON action_items(due_date) WHERE status != 'CLOSED';
`;

/** Run numbered migration SQL files from the migrations directory. */
async function runMigrations() {
  const migrationsDir = path.join(__dirname, 'migrations');
  if (!fs.existsSync(migrationsDir)) {
    console.log('No migrations directory found, skipping file migrations.');
    return;
  }

  const files = fs.readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const filePath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(filePath, 'utf-8');
    console.log(`  Running migration: ${file}`);
    try {
      await pool.query(sql);
      console.log(`  OK ${file} applied.`);
    } catch (err: any) {
      // Idempotent: ignore duplicate column/type errors
      if (
        err.code === '42701' || // duplicate_column
        err.code === '42710'    // duplicate_object (type already exists)
      ) {
        console.log(`  OK ${file} already applied (skipped).`);
      } else {
        throw err;
      }
    }
  }
}

export async function migrate() {
  console.log('Running CAPA Wizard database migration...');
  // 1. Run the inline schema (CREATE IF NOT EXISTS — always idempotent)
  //    Enums use bare CREATE TYPE (no IF NOT EXISTS in PG), so catch duplicate errors.
  try {
    await pool.query(SCHEMA);
    console.log('Base schema applied.');
  } catch (err: any) {
    if (err.code === '42710') { // duplicate_object — types already exist
      console.log('Base schema already exists (skipped enum creation).');
    } else {
      throw err;
    }
  }

  // 2. Run numbered migration files (ALTER TABLE — idempotent via IF NOT EXISTS + error handling)
  await runMigrations();

  console.log('Migration complete.');
}

if (require.main === module) {
  migrate().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
}
