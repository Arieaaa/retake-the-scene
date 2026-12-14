import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EpisodeId, Params, PlayerView, TurnInput } from '../../shared/contracts';
import { createHandler } from '../../server/api/handler';
import { SqliteRepository } from '../../server/store/sqlite';

const ORIGIN = 'https://retake.test';
const branchPath = (view: PlayerView) => `/api/runs/${view.runId}/branches/${view.branchId}`;
let repository: SqliteRepository;
let handle: ReturnType<typeof createHandler>;

beforeEach(() => {
  repository = new SqliteRepository(':memory:');
  handle = createHandler({ repository, origin: ORIGIN, now: () => Date.UTC(2026, 0, 1) });
});
afterEach(() => { repository?.close(); });

function request(path: string, cookie = '', options: { method?: string; body?: unknown } = {}) {
  const { method = 'GET', body } = options;
  const headers = new Headers({ 'Content-Type': 'application/json', Origin: ORIGIN });
  if (cookie) headers.set('Cookie', cookie);
  return handle(new Request(`${ORIGIN}/functions/v1/app${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const post = (path: string, cookie: string, body: unknown) => request(path, cookie, { method: 'POST', body });
async function session() {
  const response = await post('/api/session', '', {});
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie')!.split(';')[0];
}
async function start(cookie: string, episodeId: EpisodeId) {
  const response = await post('/api/runs', cookie, { episodeId, createKey: randomUUID() });
  expect(response.status).toBe(201);
  return await response.json() as PlayerView;
}
function input(view: PlayerView, actionId: string, params: Params = {}, requestId: string = randomUUID()): TurnInput {
  return { requestId, expectedRevision: view.revision, stage: view.stage, actionId, params };
}

describe('save capacity must never strand a run', () => {
  it('still lets the player end the run once the save has reached its size limit', async () => {
    const cookie = await session();
    let view = await start(cookie, 'reply');
    const first = await post(`${branchPath(view)}/turns`, cookie, input(view, 'move_one', { x: '28', y: '25', rotation: '0' }));
    expect(first.status).toBe(200);
    view = await first.json() as PlayerView;
    expect(view.wordPlay?.effect).toBe('ten');

    let limited = false;
    for (let i = 0; i < 200 && !limited; i++) {
      const response = await post(`${branchPath(view)}/turns`, cookie, input(view, 'move_one', { x: i % 2 === 0 ? '30' : '28', y: '25', rotation: '0' }));
      if (response.status === 200) { view = await response.json() as PlayerView; continue; }
      expect(response.status).toBe(429);
      expect((await response.json() as { code: string }).code).toBe('SAVE_LIMIT');
      limited = true;
    }
    expect(limited, 'the size limit should be reachable by repeated moves').toBe(true);

    const finished = await post(`${branchPath(view)}/turns`, cookie, input(view, 'finish_wordplay'));
    const body = await finished.json() as PlayerView & { code?: string };
    expect(finished.status, JSON.stringify(body)).toBe(200);
    expect(body.status).toBe('ended');
    expect(body.ending?.id).toBe('reply.wordplay');
  });
});

describe('replayed request classification', () => {
  it('answers 409 for a changed replay of a committed requestId even when a required parameter is missing', async () => {
    const cookie = await session();
    const view = await start(cookie, 'romance');
    const requestId = 'replay-forward-1';
    const params = { forwardEventId: String(view.presentation.friendForwardPreviewEventId) };
    const committed = await post(`${branchPath(view)}/turns`, cookie, input(view, 'ask_friend', params, requestId));
    expect(committed.status).toBe(200);

    const identical = await post(`${branchPath(view)}/turns`, cookie, input(view, 'ask_friend', params, requestId));
    expect(identical.status).toBe(200);

    const missing = await post(`${branchPath(view)}/turns`, cookie, input(view, 'ask_friend', {}, requestId));
    const body = await missing.json() as { code: string; message: string };
    expect(missing.status, JSON.stringify(body)).toBe(409);
    expect(body.code).toBe('VERSION_CONFLICT');
  });
});
