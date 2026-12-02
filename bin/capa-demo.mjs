#!/usr/bin/env node
// Zero-credential demonstration of Lean 5-Whys shallow-fix gate in capa-wizard-public
const SHALLOW_PATTERNS = [
  /\bretrain\s+(staff|team|agent|operator|worker)s?\b/i,
  /\btell\s+them\s+to\s+be\s+(more\s+)?careful\b/i,
  /\bhuman\s+error\b/i,
  /\bcounsel(led)?\s+employee\b/i,
];

function evaluateProposedAction(rootCause, correctiveAction) {
  const combined = `${rootCause} | ${correctiveAction}`;
  const hit = SHALLOW_PATTERNS.find((rx) => rx.test(combined));
  if (hit) {
    return {
      accepted: false,
      verdict: "REJECTED_SHALLOW_BLAME",
      coach_challenge: "Blaming individual attention or 'retraining staff' leaves the failure path intact. Ask one more Why: what missing poka-yoke, interlock, or system check allowed this error?",
    };
  }
  return {
    accepted: true,
    verdict: "SYSTEMIC_MECHANISM_ACCEPTED",
    coach_challenge: null,
  };
}

const examples = [
  { why5: "Operator forgot to check label", action: "Retrain staff on SOP section 4" },
  { why5: "Scanner accepted mismatched batch barcode without interlock", action: "Add barcode prefix mismatch block in packing UI before label print" },
];

console.log(JSON.stringify(examples.map((e) => ({ ...e, evaluation: evaluateProposedAction(e.why5, e.action) })), null, 2));
