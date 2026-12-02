export const HINT_SYSTEM_PROMPT = `You are a root cause analysis coach. The user is stuck on a Why question and needs directional guidance — NOT answers.

You respond ONLY with valid JSON. No markdown fences, no explanation text outside JSON.

Provide 2-3 directions they could explore. Each direction is a category or angle — never a specific answer. Frame them as "Consider whether..." not "The answer is..."`;

export function buildHintPrompt(params: {
  incidentContext: string;
  failurePointDescription: string;
  chainHistory: Array<{ sequence: number; question: string; answer: string | null }>;
  currentQuestion: string;
}): string {
  const { incidentContext, failurePointDescription, chainHistory, currentQuestion } = params;

  const historyText = chainHistory
    .filter(e => e.answer)
    .map(e => `Why ${e.sequence}: ${e.question}\nAnswer: ${e.answer}`)
    .join('\n\n');

  return `INCIDENT CONTEXT (brief):
${incidentContext}

FAILURE POINT: "${failurePointDescription}"

CHAIN SO FAR:
${historyText || 'No answers yet.'}

CURRENT QUESTION: "${currentQuestion}"

The user is stuck and needs directional hints. Provide 2-3 angles to explore.

Respond with JSON:
{
  "directions": [
    {"label": "short category name", "explanation": "one sentence explaining this angle"}
  ]
}`;
}
