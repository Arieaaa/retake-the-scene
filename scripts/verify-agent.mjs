// Starts the local backend with the configured NPC agent and plays one free-play turn against the real model.
// Usage: node scripts/verify-agent.mjs      (needs RETAKE_AGENT_* in .env or the environment; never prints the key)
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.RETAKE_VERIFY_PORT ?? 5177);
const origin = `http://127.0.0.1:${port}`;
const base = `${origin}/functions/v1/app`;
const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'dev/server.mjs'], {
  cwd: root, env: { ...process.env, RETAKE_PORT: String(port), RETAKE_DB_PATH: ':memory:' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', chunk => { log += chunk; });
server.stderr.on('data', chunk => { log += chunk; });

let cookie = '';
async function call(path, body) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', origin, ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return { status: response.status, data: await response.json() };
}
async function ready() {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { const response = await fetch(`${base}/api/episodes`); if (response.ok) return true; } catch { /* not up yet */ }
    await new Promise(done => setTimeout(done, 250));
  }
  return false;
}

try {
  if (!await ready()) throw new Error(`backend did not start:\n${log}`);
  if (!/live NPC enabled/.test(log)) throw new Error(`no model is configured, so the rule-driven character answered instead; set RETAKE_AGENT_BASE_URL, RETAKE_AGENT_API_KEY and RETAKE_AGENT_MODEL in .env to verify a real model\n${log}`);
  await call('/api/session', {});
  const run = await call('/api/runs', { episodeId: 'office', createKey: `verify-${Date.now()}` });
  const started = Date.now();
  const turn = await call(`/api/runs/${run.data.runId}/branches/${run.data.branchId}/turns`, {
    requestId: 'verify-1', expectedRevision: run.data.revision, stage: 1, actionId: 'free_dialogue',
    params: { text: '既然是系统在值夜班，为什么不让系统来开会？', target: 'boss', channel: 'work', kind: 'speech' },
  });
  const reply = (turn.data.visibleEvents ?? []).at(-1);
  console.log(JSON.stringify({
    status: turn.status, elapsedMs: Date.now() - started,
    freePlayMode: turn.data.freePlay?.responseMode ?? null,
    reply: reply ? { actor: reply.actorName, source: reply.source, text: reply.text } : null,
    error: turn.data.code ?? null,
  }, null, 2));
  if (turn.status !== 200 || !reply) process.exitCode = 1;
} catch (error) {
  console.error(String(error.message ?? error));
  process.exitCode = 1;
} finally {
  server.kill('SIGTERM');
}
