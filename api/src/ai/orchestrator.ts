import Anthropic from '@anthropic-ai/sdk';
import {
  LAYER_1_IDENTITY,
  LAYER_2_METHODOLOGY,
  LAYER_3_PUSHBACK,
  buildLayer4Context,
} from './prompts';
import type { PhaseContext, AIResponse } from './types';

const anthropic = new Anthropic(); // uses ANTHROPIC_API_KEY env var

export async function chat(
  userMessage: string,
  context: PhaseContext
): Promise<AIResponse> {
  const systemPrompt = [
    LAYER_1_IDENTITY,
    LAYER_2_METHODOLOGY,
    LAYER_3_PUSHBACK,
    buildLayer4Context({
      capaNumber: context.capaNumber,
      phase: context.phase,
      fishboneCategory: context.fishboneCategory,
      recentMessages: context.previousMessages.slice(-10),
      structuredDataSoFar: context.structuredData,
    }),
  ].join('\n\n');

  const messages = [
    ...context.previousMessages.map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user' as const, content: userMessage },
  ];

  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 1024,
    system: systemPrompt,
    messages,
  });

  const content = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');

  return { content };
}

export async function* chatStream(
  userMessage: string,
  context: PhaseContext
): AsyncGenerator<string> {
  const systemPrompt = [
    LAYER_1_IDENTITY,
    LAYER_2_METHODOLOGY,
    LAYER_3_PUSHBACK,
    buildLayer4Context({
      capaNumber: context.capaNumber,
      phase: context.phase,
      fishboneCategory: context.fishboneCategory,
      recentMessages: context.previousMessages.slice(-10),
      structuredDataSoFar: context.structuredData,
      phaseProgress: context.phaseProgress,
    }),
  ].join('\n\n');

  const messages = [
    ...context.previousMessages.map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user' as const, content: userMessage },
  ];

  const stream = anthropic.messages.stream({
    model: 'claude-sonnet-4-6',
    max_tokens: 1024,
    system: systemPrompt,
    messages,
  });

  for await (const event of stream) {
    if (
      event.type === 'content_block_delta' &&
      event.delta.type === 'text_delta'
    ) {
      yield event.delta.text;
    }
  }
}

/** Strip markdown code fences and extract the first valid JSON object or array. */
function parseJSON(text: string): Record<string, unknown> {
  // Remove ```json ... ``` or ``` ... ``` fences
  const stripped = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  // Find the first { or [ to handle any preamble text
  const start = Math.min(
    stripped.indexOf('{') === -1 ? Infinity : stripped.indexOf('{'),
    stripped.indexOf('[') === -1 ? Infinity : stripped.indexOf('['),
  );
  const jsonStr = start === Infinity ? stripped : stripped.slice(start);
  return JSON.parse(jsonStr);
}

export async function generateStructuredJSON(
  systemPrompt: string,
  userPrompt: string
): Promise<Record<string, unknown>> {
  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 2048,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  });

  const text = response.content[0].type === 'text' ? response.content[0].text : '';
  return parseJSON(text);
}

export async function extractStructuredData(
  phase: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
): Promise<Record<string, unknown> | null> {
  // Dynamic import to avoid circular dependency
  const { EXTRACTION_SYSTEM_PROMPT, EXTRACTION_SCHEMAS } = await import('./prompts');

  const schema = EXTRACTION_SCHEMAS[phase];
  if (!schema) return null;

  const conversationText = messages
    .map((m) => `${m.role === 'user' ? 'Human' : 'AI'}: ${m.content}`)
    .join('\n');

  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 512,
      system: EXTRACTION_SYSTEM_PROMPT,
      messages: [{ role: 'user' as const, content: `${schema}\n\nConversation:\n${conversationText}` }],
    });

    const text = response.content[0].type === 'text' ? response.content[0].text : '';
    return parseJSON(text);
  } catch (err) {
    console.error('Structured data extraction LLM call failed:', err);
    return null;
  }
}
