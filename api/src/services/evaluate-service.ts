import Anthropic from '@anthropic-ai/sdk';
import { query } from '../db/pool';
import { EVALUATION_SYSTEM_PROMPT, EVALUATION_CRITERIA } from '../ai/evaluation-prompts';
import { v4 as uuidv4 } from 'uuid';

export interface EvalCard {
  id: string;
  type: 'issue' | 'rewrite';
  field: string | null;
  message: string;
  current?: string;
  rewrite?: string;
}

export interface EvalResult {
  passed: boolean;
  cards: EvalCard[];
}

const anthropic = new Anthropic();

export async function evaluatePhase(capaId: string, phase: string): Promise<EvalResult> {
  const criteria = EVALUATION_CRITERIA[phase];
  if (!criteria) {
    // Phases with no evaluation criteria (REVIEW, TRACKING, etc.) auto-pass
    return { passed: true, cards: [] };
  }

  const context = await gatherPhaseContext(capaId, phase);
  const today = new Date().toISOString().split('T')[0];
  const userPrompt = `Today's date: ${today}\n\n${criteria}\n\nCurrent phase data:\n${JSON.stringify(context, null, 2)}`;

  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 1024,
    system: EVALUATION_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userPrompt }],
  });

  const text = response.content[0].type === 'text' ? response.content[0].text : '{}';

  let result: EvalResult;
  try {
    // Extract the JSON object — Claude sometimes emits reasoning text before the JSON
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON object found in response');
    result = JSON.parse(jsonMatch[0]);
    // Ensure cards have IDs
    result.cards = (result.cards || []).map((c: EvalCard) => ({ ...c, id: c.id || uuidv4() }));
  } catch (e) {
    console.error('[evaluate] JSON parse failed. Raw response:', text, 'Error:', e);
    result = { passed: false, cards: [{ id: uuidv4(), type: 'issue', field: null, message: 'Evaluation failed to parse. Please try again.' }] };
  }

  // Persist pass state
  await query(
    `INSERT INTO capa_phase_states (capa_id, phase, ai_approved, approved_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (capa_id, phase) DO UPDATE
       SET ai_approved = EXCLUDED.ai_approved,
           approved_at = EXCLUDED.approved_at`,
    [capaId, phase, result.passed, result.passed ? new Date() : null],
  );

  return result;
}

export async function getPhaseApproval(capaId: string, phase: string): Promise<boolean> {
  const { rows } = await query(
    `SELECT ai_approved FROM capa_phase_states WHERE capa_id = $1 AND phase = $2`,
    [capaId, phase],
  );
  return rows[0]?.ai_approved ?? false;
}

export async function clearPhaseApproval(capaId: string, phase: string): Promise<void> {
  await query(
    `UPDATE capa_phase_states SET ai_approved = false, approved_at = null WHERE capa_id = $1 AND phase = $2`,
    [capaId, phase],
  );
}

async function gatherPhaseContext(capaId: string, phase: string): Promise<Record<string, unknown>> {
  const { rows: [capa] } = await query(`SELECT * FROM capas WHERE id = $1`, [capaId]);
  if (!capa) throw new Error('CAPA not found');

  switch (phase) {
    case 'INITIATION':
      return {
        title: capa.title,
        department: capa.department,
        line_head_id: capa.line_head_id,
        incident_date: capa.incident_date,
        due_date: capa.due_date,
      };

    case 'FACTS_IMPACT': {
      return {
        customers_affected: capa.customers_affected,
        duration_start: capa.duration_start,
        duration_end: capa.duration_end,
        monetary_impact: capa.monetary_impact,
        sla_breaches: capa.sla_breaches,
        other_impact: capa.other_impact,
        summary: capa.summary,
      };
    }

    case 'FACTS_INCIDENT': {
      const { rows: questions } = await query(
        `SELECT cluster, question, answer FROM incident_questions WHERE capa_id = $1 ORDER BY cluster, id`,
        [capaId],
      );
      const { rows: timeline } = await query(
        `SELECT event_time, description FROM timeline_events WHERE capa_id = $1 ORDER BY event_time`,
        [capaId],
      );
      return { questions, timeline };
    }

    case 'FISHBONE': {
      const { rows: categories } = await query(
        `SELECT fc.name, fc.standard_6m,
                json_agg(json_build_object(
                  'description', fp.description,
                  'validation_status', fp.validation_status,
                  'user_response', fp.user_response
                ) ORDER BY fp.id) FILTER (WHERE fp.id IS NOT NULL) AS failure_points
         FROM fishbone_categories fc
         LEFT JOIN failure_points fp ON fp.category_id = fc.id
         WHERE fc.capa_id = $1
         GROUP BY fc.id, fc.name, fc.standard_6m
         ORDER BY fc.sort_order`,
        [capaId],
      );
      return { categories };
    }

    case 'FIVE_WHY': {
      const { rows: chains } = await query(
        `SELECT fwc.id, fp.description AS failure_point,
                json_agg(json_build_object(
                  'sequence', we.sequence,
                  'answer', we.answer,
                  'depth_assessment', we.depth_assessment
                ) ORDER BY we.sequence) FILTER (WHERE we.id IS NOT NULL) AS whys
         FROM five_why_chains fwc
         JOIN failure_points fp ON fp.id = fwc.failure_point_id
         LEFT JOIN why_entries we ON we.chain_id = fwc.id
         WHERE fwc.capa_id = $1
         GROUP BY fwc.id, fp.description
         ORDER BY fwc.created_at`,
        [capaId],
      );
      return { chains };
    }

    case 'ACTIONS': {
      const { rows: actions } = await query(
        `SELECT description, owner_id, due_date, status, priority
         FROM action_items WHERE capa_id = $1 ORDER BY created_at`,
        [capaId],
      );
      return { actions };
    }

    default:
      return {};
  }
}
