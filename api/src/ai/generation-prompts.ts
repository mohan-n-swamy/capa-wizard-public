/**
 * Prompt templates and builders for AI-powered fishbone and 5-why analysis.
 * These are used to generate structured root cause analysis diagrams.
 */

// ============================================================================
// FISHBONE (Ishikawa Diagram) Prompts
// ============================================================================

export const FISHBONE_SYSTEM_PROMPT = `You are a quality management expert conducting root cause analysis.`;

export const FISHBONE_GENERATION_PROMPT = `INCIDENT CONTEXT:
{incident_description}
{impact_data}
{detection_qa}
{diagnosis_qa}
{containment_qa}
{customer_rescue_qa}

Generate failure points for an Ishikawa fishbone diagram.
For each of the 6 categories, identify 3-5 specific controls
that SHOULD have existed for this type of incident.

Only include controls relevant to this specific incident.
Do NOT generate generic quality management checkpoints.

For each failure point, write a pointed yes/no validation question
that determines whether this control existed and worked.

Respond in JSON:
{
  "categories": [
    {
      "standard_6m": "PEOPLE",
      "failure_points": [
        {
          "description": "No training program for coupon creation workflows",
          "ai_question": "Was there a documented training program that covered coupon creation limits and approval workflows?"
        }
      ]
    }
  ]
}`;

export interface FishboneContext {
  incident_description: string;
  impact_data: string;
  detection_qa: string;
  diagnosis_qa: string;
  containment_qa: string;
  customer_rescue_qa: string;
}

/**
 * Builds the fishbone user prompt by replacing context placeholders.
 * @param context Object containing the 6 context sections
 * @returns Fully instantiated prompt ready for AI
 */
export function buildFishboneUserPrompt(context: FishboneContext): string {
  return FISHBONE_GENERATION_PROMPT
    .replace('{incident_description}', context.incident_description)
    .replace('{impact_data}', context.impact_data)
    .replace('{detection_qa}', context.detection_qa)
    .replace('{diagnosis_qa}', context.diagnosis_qa)
    .replace('{containment_qa}', context.containment_qa)
    .replace('{customer_rescue_qa}', context.customer_rescue_qa);
}

// ============================================================================
// 5-WHY Analysis Prompts
// ============================================================================

export const FIVE_WHY_SYSTEM_PROMPT = `You are conducting 5-Why root cause analysis. You respond only with valid JSON — no markdown fences, no explanation text outside the JSON.`;

export const FIVE_WHY_GENERATION_PROMPT = `INCIDENT CONTEXT:
{full_capa_context}

FAILED CONTROLS (from fishbone):
{red_failure_points_with_descriptions}

For each failed control, generate a complete why-chain.

RULES:
- Each "why" must directly explain WHY the previous answer happened
- Reach systemic root causes (policy gaps, missing processes, structural failures)
- NEVER end at individual blame or luck
- NEVER write meta-commentary like "there are two branches here" as an answer
- If a failure point has two INDEPENDENT root cause paths, output TWO separate chain objects with the same failure_point_id but different failure_description suffixes (e.g. "... [Path A]" and "... [Path B]") — each with its own complete levels array
- Minimum 3 levels, maximum 7 per chain
- Set is_root_cause: true on the deepest level of each chain
- Provide a suggested_action on every root cause level

Respond with raw JSON only (no markdown fences):
{
  "chains": [
    {
      "failure_point_id": "uuid-of-failure-point",
      "failure_description": "Short label for what failed",
      "levels": [
        {
          "depth": 1,
          "question": "Why did X happen?",
          "answer": "Because Y was missing"
        },
        {
          "depth": 2,
          "question": "Why was Y missing?",
          "answer": "Because Z was never defined"
        },
        {
          "depth": 3,
          "question": "Why was Z never defined?",
          "answer": "No process owner was assigned to define it",
          "is_root_cause": true,
          "suggested_action": "Assign a process owner for Z with a 30-day deadline to define and document it"
        }
      ]
    }
  ]
}`;

/**
 * Builds the 5-why user prompt by replacing context placeholders.
 * @param context Full CAPA context string
 * @param failedPoints String description of failed controls from fishbone
 * @returns Fully instantiated prompt ready for AI
 */
export function buildFiveWhyUserPrompt(context: string, failedPoints: string): string {
  return FIVE_WHY_GENERATION_PROMPT
    .replace('{full_capa_context}', context)
    .replace('{red_failure_points_with_descriptions}', failedPoints);
}
