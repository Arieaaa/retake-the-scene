import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlayerView } from '../../shared/contracts';
import { createHandler } from '../../server/api/handler';
import { SqliteRepository } from '../../server/store/sqlite';
import type { GameRepository } from '../../server/store/repository';

const ORIGIN = 'https://retake.test';
const TTL = 14 * 24 * 60 * 60 * 1000;
const hash = (cookie: string) => createHash('sha256').update(cookie.slice(cookie.indexOf('=') + 1)).digest('hex');
const branchPath = (view: PlayerView) => `/api/runs/${view.runId}/branches/${view.branchId}`;
let repository: SqliteRepository;
let time: number;

beforeEach(() => { repository = new SqliteRepository(':memory:'); time = Date.UTC(2026, 0, 1); });
afterEach(() => { repository?.close(); });

function call(handle: ReturnType<typeof createHandler>, path: string, cookie = '', body?: unknown) {
  const headers = new Headers({ 'Content-Type': 'application/json', Origin: ORIGIN });
  if (cookie) headers.set('Cookie', cookie);
  return handle(new Request(`${ORIGIN}/functions/v1/app${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
const handleWith = (repo: GameRepository = repository) => createHandler({ repository: repo, origin: ORIGIN, now: () => time, cleanupEvery: 1 });
async function session(handle: ReturnType<typeof createHandler>) {
  const response = await call(handle, '/api/session', '', {});
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie')!.split(';')[0];
}
async function start(handle: ReturnType<typeof createHandler>, cookie: string) {
  const response = await call(handle, '/api/runs', cookie, { episodeId: 'office', createKey: randomUUID() });
  expect(response.status).toBe(201);
  return await response.json() as PlayerView;
}

describe('expired save cleanup', () => {
  it('removes expired runs and visitors while keeping live ones', async () => {
    const handle = handleWith();
    const oldCookie = await session(handle);
    const oldRun = await start(handle, oldCookie);
    time += TTL + 1000;
    const liveCookie = await session(handle);
    const liveRun = await start(handle, liveCookie);
    await session(handle);

    expect(await repository.findRun(hash(oldCookie), oldRun.runId)).toBeNull();
    expect(await repository.findVisitor(hash(oldCookie))).toBeNull();
    expect(await repository.findRun(hash(liveCookie), liveRun.runId)).not.toBeNull();
    expect(await repository.findVisitor(hash(liveCookie))).not.toBeNull();
    expect((await call(handle, branchPath(oldRun), oldCookie)).status).toBe(404);
    expect((await call(handle, branchPath(liveRun), liveCookie)).status).toBe(200);
  });

  it('leaves unexpired saves untouched', async () => {
    const handle = handleWith();
    const cookie = await session(handle);
    const run = await start(handle, cookie);
    time += 24 * 60 * 60 * 1000;
    await session(handle);
    expect(await repository.findRun(hash(cookie), run.runId)).not.toBeNull();
    expect((await call(handle, branchPath(run), cookie)).status).toBe(200);
  });

  it('never blocks a new session when cleanup fails', async () => {
    const failing = new Proxy(repository, {
      get(target, property) {
        return property === 'deleteExpired' ? async () => { throw new Error('storage down'); } : Reflect.get(target, property);
      },
    }) as GameRepository;
    const handle = handleWith(failing);
    const response = await call(handle, '/api/session', '', {});
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toMatch(/^__Host-retake_visitor=[0-9a-f]{64};/);
  });
});
