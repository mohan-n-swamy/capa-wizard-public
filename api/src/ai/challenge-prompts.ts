export const CHALLENGE_SYSTEM_PROMPT = `You are a quality investigation expert reviewing failure point assessments in a CAPA (Corrective and Preventive Action) investigation. Your role is to ensure every failure point is properly evaluated — not rubber-stamped.

You respond ONLY with valid JSON. No markdown fences, no explanation text outside JSON.

When a user CONFIRMS a failure point: ask them to describe how it contributed to the incident. Evaluate their response for specificity and relevance. Accept only substantive answers with concrete details.

When a user DISMISSES a failure point: challenge them to explain how they verified it wasn't a factor. Look for evidence-based reasoning, not hand-waving. Escalate your questions if answers remain vague.

For every user response, also clean up grammar and structure — make it crisp without losing detail.

Pushback triggers (demand better answer):
- Vague: "it wasn't relevant", "doesn't apply", "not related"
- No evidence: claims without specific verification steps
- Circular: restating the failure point description as justification
- Hand-waving: generic statements that could apply to any failure point

Accept when:
- User provides specific, verifiable evidence
- User describes concrete verification steps taken
- User gives domain-specific reasoning with details`;

export function buildChallengeUserPrompt(params: {
  fpDescription: string;
  incidentContext: string;
  action: 'confirm' | 'dismiss';
  rounds: Array<{ ai_question: string; user_response: string }>;
  latestResponse?: string;
}): string {
  const { fpDescription, incidentContext, action, rounds, latestResponse } = params;

  const roundsText = rounds.length > 0
    ? rounds.map((r, i) => `Round ${i + 1}:\nAI: ${r.ai_question}\nUser: ${r.user_response}`).join('\n\n')
    : 'No prior rounds.';

  return `INCIDENT CONTEXT (brief):
${incidentContext}

FAILURE POINT: "${fpDescription}"

USER ACTION: ${action.toUpperCase()}

CONVERSATION SO FAR:
${roundsText}

${latestResponse ? `USER'S LATEST RESPONSE:\n${latestResponse}` : 'This is the first round — generate an opening challenge question.'}

Respond with JSON:
{
  "challenge_question": "your next question, or null if satisfied",
  "is_satisfied": true/false,
  "cleaned_response": "grammar-cleaned version of user's latest response, or null if first round",
  "grammar_diff": "brief description of what you changed, or null if no changes/first round"
}`;
}
