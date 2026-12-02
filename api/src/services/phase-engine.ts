import { query } from '../db/pool';
import type { CAPAPhase } from '../ai/types';

export interface PhaseValidation {
  complete: boolean;
  missing: string[];
  progress: number; // 0-100
}

const PHASE_ORDER: CAPAPhase[] = [
  'INITIATION',
  'FACTS_IMPACT',
  'FACTS_INCIDENT',
  'FISHBONE',
  'FIVE_WHY',
  'ACTIONS',
  'REVIEW',
  'TRACKING',
  'IMPACT_ANALYSIS',
  'CLOSURE',
];

export function nextPhase(current: CAPAPhase): CAPAPhase | null {
  const idx = PHASE_ORDER.indexOf(current);
  return idx >= 0 && idx < PHASE_ORDER.length - 1 ? PHASE_ORDER[idx + 1] : null;
}

export async function validatePhase(
  capaId: string,
  phase: CAPAPhase,
): Promise<PhaseValidation> {
  switch (phase) {
    case 'INITIATION':
      return validateInitiation(capaId);
    case 'FACTS_IMPACT':
      return validateFactsImpact(capaId);
    case 'FACTS_INCIDENT':
      return validateFactsIncident(capaId);
    case 'FISHBONE':
      return validateFishbone(capaId);
    case 'FIVE_WHY':
      return validateFiveWhy(capaId);
    case 'ACTIONS':
      return validateActions(capaId);
    case 'REVIEW':
      return validateReview(capaId);
    case 'TRACKING':
      return validateTracking(capaId);
    case 'IMPACT_ANALYSIS':
      // Impact metrics are optional — always passes
      return { complete: true, missing: [], progress: 100 };
    case 'CLOSURE':
      return validateClosure(capaId);
    default:
      return { complete: true, missing: [], progress: 100 };
  }
}

async function validateInitiation(capaId: string): Promise<PhaseValidation> {
  const { rows } = await query(
    `SELECT title, incident_date, department, line_head_id FROM capas WHERE id = $1`,
    [capaId],
  );

  if (rows.length === 0) {
    return { complete: false, missing: ['CAPA not found'], progress: 0 };
  }

  const capa = rows[0];
  const required = [
    { field: 'title', label: 'Incident description' },
    { field: 'incident_date', label: 'Incident date' },
    { field: 'department', label: 'Department' },
    { field: 'line_head_id', label: 'Line head assignment' },
  ];

  const missing = required
    .filter((r) => !capa[r.field])
    .map((r) => r.label);

  const filled = required.length - missing.length;
  return {
    complete: missing.length === 0,
    missing,
    progress: Math.round((filled / required.length) * 100),
  };
}

async function validateFactsImpact(capaId: string): Promise<PhaseValidation> {
  const { rows } = await query(
    `SELECT customers_affected, duration_start, duration_end, monetary_impact
     FROM capas WHERE id = $1`,
    [capaId],
  );

  if (rows.length === 0) {
    return { complete: false, missing: ['CAPA not found'], progress: 0 };
  }

  const capa = rows[0];
  const missing: string[] = [];

  if (capa.customers_affected == null) missing.push('Number of customers affected');
  if (capa.duration_start == null && capa.duration_end == null) missing.push('Impact duration (start or end date)');
  if (capa.monetary_impact == null) missing.push('Monetary impact');

  const total = 3;
  const filled = total - missing.length;
  return {
    complete: missing.length === 0,
    missing,
    progress: Math.round((filled / total) * 100),
  };
}

async function validateFactsIncident(capaId: string): Promise<PhaseValidation> {
  // Facts-Incident is complete when all 4 clusters have at least one answered question
  const { rows } = await query(
    `SELECT cluster, COUNT(*) FILTER (WHERE answer IS NOT NULL) AS answered
     FROM incident_questions
     WHERE capa_id = $1
     GROUP BY cluster`,
    [capaId],
  );

  const clusters = ['detection', 'diagnosis', 'containment', 'customer_rescue'];
  const answeredClusters = new Set(
    rows.filter((r: { cluster: string; answered: string }) => Number(r.answered) > 0).map((r: { cluster: string }) => r.cluster),
  );

  const missing = clusters
    .filter((c) => !answeredClusters.has(c))
    .map((c) => `${c.replace('_', ' ')} questions`);

  const filled = clusters.length - missing.length;
  return {
    complete: missing.length === 0,
    missing,
    progress: Math.round((filled / clusters.length) * 100),
  };
}

async function validateFishbone(capaId: string): Promise<PhaseValidation> {
  // All failure points must be resolved (CONFIRMED, RULED_OUT, or FLAGGED)
  const fpResult = await query(
    `SELECT COUNT(*) as total,
            COUNT(*) FILTER (WHERE validation_status IN ('CONFIRMED', 'RULED_OUT', 'FLAGGED')) as resolved
     FROM failure_points fp
     JOIN fishbone_categories fc ON fp.category_id = fc.id
     WHERE fc.capa_id = $1`,
    [capaId]
  );
  const { total = '0', resolved = '0' } = fpResult.rows[0] ?? {};
  const complete = parseInt(total) > 0 && parseInt(total) === parseInt(resolved);
  const progress = parseInt(total) > 0 ? Math.round((parseInt(resolved) / parseInt(total)) * 100) : 0;
  return {
    complete,
    missing: complete ? [] : [`${parseInt(total) - parseInt(resolved)} failure points still need review`],
    progress,
  };
}

async function validateFiveWhy(capaId: string): Promise<PhaseValidation> {
  // All chains must be COMPLETE with accepted actions, AND all FPs must be resolved
  const chainResult = await query(
    `SELECT COUNT(*) as total,
            COUNT(*) FILTER (WHERE status = 'COMPLETE') as complete
     FROM five_why_chains WHERE capa_id = $1`,
    [capaId]
  );
  const { total = '0', complete: completeCount = '0' } = chainResult.rows[0] ?? {};
  const allChainsComplete = parseInt(total) > 0 && parseInt(total) === parseInt(completeCount);
  const chainProgress = parseInt(total) > 0 ? Math.round((parseInt(completeCount) / parseInt(total)) * 100) : 0;

  // Also check fishbone is complete (gate)
  const fpResult2 = await query(
    `SELECT COUNT(*) as total,
            COUNT(*) FILTER (WHERE validation_status IN ('CONFIRMED', 'RULED_OUT', 'FLAGGED')) as resolved
     FROM failure_points fp
     JOIN fishbone_categories fc ON fp.category_id = fc.id
     WHERE fc.capa_id = $1`,
    [capaId]
  );
  const fpComplete = parseInt(fpResult2.rows[0].total) > 0 && parseInt(fpResult2.rows[0].total) === parseInt(fpResult2.rows[0].resolved);

  return {
    complete: allChainsComplete && fpComplete,
    missing: [
      ...(fpComplete ? [] : ['Fishbone validation not complete']),
      ...(allChainsComplete ? [] : [`${parseInt(total) - parseInt(completeCount)} chains still need root cause analysis`]),
    ],
    progress: chainProgress,
  };
}

async function validateActions(capaId: string): Promise<PhaseValidation> {
  const { rows } = await query(
    `SELECT id, action, owner_id, due_date, status FROM action_items WHERE capa_id = $1`,
    [capaId],
  );

  if (rows.length === 0) {
    return { complete: false, missing: ['No action items created yet'], progress: 0 };
  }

  const missing: string[] = [];
  for (const row of rows) {
    const a = row as { id: string; action: string; owner_id: string | null; due_date: string | null; status: string };
    if (!a.owner_id) missing.push(`Action "${a.action.slice(0, 40)}…" needs an owner`);
    if (!a.due_date) missing.push(`Action "${a.action.slice(0, 40)}…" needs a due date`);
  }

  const totalChecks = rows.length * 2; // owner + due_date per action
  const passed = totalChecks - missing.length;
  return {
    complete: missing.length === 0,
    missing,
    progress: Math.round((passed / totalChecks) * 100),
  };
}

async function validateReview(capaId: string): Promise<PhaseValidation> {
  const { rows } = await query(
    `SELECT decision FROM bar_raiser_reviews WHERE capa_id = $1`,
    [capaId],
  );

  if (rows.length === 0) {
    return { complete: false, missing: ['No bar raiser review submitted yet'], progress: 25 };
  }

  const approved = rows.some((r: { decision: string }) => r.decision === 'APPROVED');
  if (!approved) {
    return {
      complete: false,
      missing: ['No APPROVED review yet — rework or resubmit required'],
      progress: 50,
    };
  }

  return { complete: true, missing: [], progress: 100 };
}

async function validateTracking(capaId: string): Promise<PhaseValidation> {
  const { rows } = await query(
    `SELECT status FROM action_items WHERE capa_id = $1`,
    [capaId],
  );

  if (rows.length === 0) {
    return { complete: false, missing: ['No action items to track'], progress: 0 };
  }

  const open = rows.filter((r: { status: string }) => r.status !== 'CLOSED');
  if (open.length > 0) {
    return {
      complete: false,
      missing: [`${open.length} action item(s) still open — all must be CLOSED`],
      progress: Math.round(((rows.length - open.length) / rows.length) * 100),
    };
  }

  return { complete: true, missing: [], progress: 100 };
}

async function validateClosure(capaId: string): Promise<PhaseValidation> {
  const { rows } = await query(
    `SELECT role, signed_at FROM closure_signoffs WHERE capa_id = $1`,
    [capaId],
  );

  const requiredRoles = ['capa_owner', 'team_lead', 'department_head'];
  if (rows.length < 3) {
    return {
      complete: false,
      missing: ['Closure signoff slots not initialized'],
      progress: 0,
    };
  }

  const unsigned = rows
    .filter((r: { role: string; signed_at: string | null }) => !r.signed_at)
    .map((r: { role: string }) => `${r.role.replace('_', ' ')} signature pending`);

  const signed = requiredRoles.length - unsigned.length;
  return {
    complete: unsigned.length === 0,
    missing: unsigned,
    progress: Math.round((signed / requiredRoles.length) * 100),
  };
}

export async function transitionPhase(
  capaId: string,
  targetPhase: CAPAPhase,
): Promise<void> {
  await query(
    `UPDATE capas SET current_phase = $1, updated_at = NOW() WHERE id = $2`,
    [targetPhase, capaId],
  );
}

export function impactSeverity(
  customersAffected: number | null,
  durationMinutes: number | null,
  monetaryImpact: number | null,
): 'low' | 'medium' | 'high' {
  if (
    (customersAffected != null && customersAffected > 50) ||
    (durationMinutes != null && durationMinutes > 240) ||
    (monetaryImpact != null && monetaryImpact > 100000)
  ) {
    return 'high';
  }
  if (
    (customersAffected != null && customersAffected > 10) ||
    (durationMinutes != null && durationMinutes > 60) ||
    (monetaryImpact != null && monetaryImpact > 10000)
  ) {
    return 'medium';
  }
  return 'low';
}
