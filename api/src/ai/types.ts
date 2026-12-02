export type CAPAPhase =
  | 'INITIATION'
  | 'FACTS_IMPACT'
  | 'FACTS_INCIDENT'
  | 'FISHBONE'
  | 'FIVE_WHY'
  | 'ACTIONS'
  | 'REVIEW'
  | 'TRACKING'
  | 'IMPACT_ANALYSIS'
  | 'CLOSURE';

export interface PhaseContext {
  capaId: string;
  capaNumber?: string;
  phase: CAPAPhase;
  fishboneCategory?: string;
  fiveWhyChainId?: string;
  whySequence?: number;
  previousMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  structuredData: Record<string, unknown>;
  phaseProgress?: {
    complete: boolean;
    missing: string[];
    progress: number;
  };
}

export interface AIResponse {
  content: string;
  extractedData?: Record<string, unknown>;
  suggestedPhaseTransition?: CAPAPhase;
  phaseComplete?: boolean;
}
