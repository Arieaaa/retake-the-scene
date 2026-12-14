import { createOpenAiAgent } from './client';
import { createRuleAgent } from './rules';
import type { AgentFetch, ConfiguredAgent } from './types';

export type { AgentAnswer, AgentClient, AgentFetch, AgentPrompt, ConfiguredAgent } from './types';
export { createOpenAiAgent } from './client';
export { createRuleAgent } from './rules';
export { agentRoles, roleFor, type AgentRole } from './roles';

// A model agent needs all three settings; the key never reaches the browser or a saved document.
export function createModelAgentFromEnv(env: Record<string, string | undefined>, fetchImpl?: AgentFetch): ConfiguredAgent | undefined {
  const baseUrl = env.RETAKE_AGENT_BASE_URL?.trim();
  const apiKey = env.RETAKE_AGENT_API_KEY?.trim();
  const model = env.RETAKE_AGENT_MODEL?.trim();
  if (!baseUrl || !apiKey || !model) return undefined;
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('RETAKE_AGENT_BASE_URL must be an HTTP(S) URL.');
  const timeoutMs = Number(env.RETAKE_AGENT_TIMEOUT_MS ?? '6000');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 20000) throw new Error('RETAKE_AGENT_TIMEOUT_MS must be 500–20000.');
  const dailyLimit = Number(env.RETAKE_AGENT_DAILY_LIMIT ?? '2000');
  if (!Number.isInteger(dailyLimit) || dailyLimit < 1) throw new Error('RETAKE_AGENT_DAILY_LIMIT must be a positive integer.');
  return { kind: 'model', ...createOpenAiAgent({ baseUrl, apiKey, model, fetchImpl }), timeoutMs, dailyLimit };
}

// The character is always available: a model when one is configured, otherwise the rule-driven one.
export function createAgentFromEnv(env: Record<string, string | undefined>, fetchImpl?: AgentFetch): ConfiguredAgent {
  return createModelAgentFromEnv(env, fetchImpl) ?? createRuleAgent();
}
