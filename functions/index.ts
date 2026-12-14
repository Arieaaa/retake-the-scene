import { createDatabaseClient } from './_qoder/backend.mjs';
import { createAgentFromEnv, createSiteHandler } from './game.mjs';
import { SITE_ORIGIN } from './origin.mjs';

// NPC model access is optional platform configuration: a missing or unusable setting keeps the scripted path.
function agentFromEnv() {
  const read = (name: string) => { try { return Deno.env.get(name) ?? undefined; } catch { return undefined; } };
  try {
    return createAgentFromEnv({
      RETAKE_AGENT_BASE_URL: read('RETAKE_AGENT_BASE_URL'),
      RETAKE_AGENT_API_KEY: read('RETAKE_AGENT_API_KEY'),
      RETAKE_AGENT_MODEL: read('RETAKE_AGENT_MODEL'),
      RETAKE_AGENT_TIMEOUT_MS: read('RETAKE_AGENT_TIMEOUT_MS'),
      RETAKE_AGENT_DAILY_LIMIT: read('RETAKE_AGENT_DAILY_LIMIT'),
    });
  } catch {
    return undefined;
  }
}
const agent = agentFromEnv();

Deno.serve(async request => {
  try {
    const origin = Deno.env.get('RETAKE_SITE_ORIGIN') || SITE_ORIGIN;
    if (!origin) return Response.json({ code: 'SERVICE_NOT_CONFIGURED', message: '站点尚未配置演出服务。', retryable: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    return await createSiteHandler(createDatabaseClient(), origin, agent)(request);
  } catch {
    return Response.json({ code: 'SERVICE_UNAVAILABLE', message: '演出服务暂时不可用，请沿用原请求重试。', retryable: true }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
});
