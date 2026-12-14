import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EpisodeId, PlayerView } from '../../shared/contracts';
import { createHandler } from '../../server/api/handler';
import { SqliteRepository } from '../../server/store/sqlite';

const ORIGIN = 'https://retake.test';
const branchPath = (view: PlayerView) => `/api/runs/${view.runId}/branches/${view.branchId}`;
let repository: SqliteRepository;
let time: number;

beforeEach(() => { repository = new SqliteRepository(':memory:'); time = Date.UTC(2026, 0, 1); });
afterEach(() => { repository?.close(); });

function handleWith(limits: { writesPerMinute?: number; readsPerMinute?: number; sessionsPerMinute?: number }) {
  return createHandler({ repository, origin: ORIGIN, now: () => time, limits });
}
function call(handle: ReturnType<typeof createHandler>, path: string, cookie = '', body?: unknown) {
  const headers = new Headers({ 'Content-Type': 'application/json', Origin: ORIGIN });
  if (cookie) headers.set('Cookie', cookie);
  return handle(new Request(`${ORIGIN}/functions/v1/app${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
async function session(handle: ReturnType<typeof createHandler>) {
  const response = await call(handle, '/api/session', '', {});
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie')!.split(';')[0];
}
async function start(handle: ReturnType<typeof createHandler>, cookie: string, episodeId: EpisodeId = 'reply') {
  const response = await call(handle, '/api/runs', cookie, { episodeId, createKey: randomUUID() });
  expect(response.status).toBe(201);
  return await response.json() as PlayerView;
}
const move = (handle: ReturnType<typeof createHandler>, cookie: string, view: PlayerView, requestId: string, x: string) =>
  call(handle, `${branchPath(view)}/turns`, cookie, { requestId, expectedRevision: view.revision, stage: view.stage, actionId: 'move_one', params: { x, y: '25', rotation: '0' } });

describe('request rate limits', () => {
  it('limits writes per visitor, keeps reads available and says the error is retryable', async () => {
    const handle = handleWith({ writesPerMinute: 3 });
    const cookie = await session(handle);
    let view = await start(handle, cookie);
    for (const [id, x] of [['w1', '28'], ['w2', '30']] as const) {
      const response = await move(handle, cookie, view, id, x);
      expect(response.status).toBe(200);
      view = await response.json() as PlayerView;
    }
    const limited = await move(handle, cookie, view, 'w3', '28');
    const body = await limited.json() as { code: string; retryable: boolean };
    expect(limited.status).toBe(429);
    expect(body.code).toBe('RATE_LIMITED');
    expect(body.retryable).toBe(true);
    expect(limited.headers.get('retry-after')).toBe('60');
    const read = await call(handle, branchPath(view), cookie);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual(view);
  });

  it('limits new anonymous sessions', async () => {
    const handle = handleWith({ sessionsPerMinute: 2 });
    await session(handle);
    await session(handle);
    const third = await call(handle, '/api/session', '', {});
    expect(third.status).toBe(429);
    expect((await third.json() as { code: string }).code).toBe('RATE_LIMITED');
  });

  it('keeps read and write budgets separate', async () => {
    const handle = handleWith({ writesPerMinute: 5, readsPerMinute: 2 });
    const cookie = await session(handle);
    const view = await start(handle, cookie);
    expect((await call(handle, branchPath(view), cookie)).status).toBe(200);
    expect((await call(handle, branchPath(view), cookie)).status).toBe(200);
    expect((await call(handle, branchPath(view), cookie)).status).toBe(429);
    expect((await move(handle, cookie, view, 'w1', '28')).status).toBe(200);
  });

  it('lets the visitor through again once the window has passed', async () => {
    const handle = handleWith({ writesPerMinute: 2 });
    const cookie = await session(handle);
    let view = await start(handle, cookie);
    const first = await move(handle, cookie, view, 'w1', '28');
    expect(first.status).toBe(200);
    view = await first.json() as PlayerView;
    expect((await move(handle, cookie, view, 'w2', '30')).status).toBe(429);
    time += 61_000;
    expect((await move(handle, cookie, view, 'w3', '30')).status).toBe(200);
  });
});
