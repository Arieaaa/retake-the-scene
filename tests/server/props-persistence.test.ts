import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createHandler } from '../../server/api/handler';
import { SqliteRepository } from '../../server/store/sqlite';
import type { EpisodeId, Params, PlayerView } from '../../shared/contracts';

it('三套独立玩法在磁盘 SQLite 关闭重开后保留授权、裁片回执和下一声绑定', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'retake-props-'));
  const filename = join(directory, 'save.sqlite');
  const origin = 'https://retake.test';
  let repository = new SqliteRepository(filename);
  let handle = createHandler({ repository, origin });
  let cookie = '';
  const path = (view: PlayerView) => `/api/runs/${view.runId}/branches/${view.branchId}`;
  async function request(route: string, body?: unknown) {
    return handle(new Request(`${origin}/functions/v1/app${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
  }
  async function viewResponse(response: Response, status = 200): Promise<PlayerView> {
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(status);
    return result as PlayerView;
  }
  async function start(episodeId: EpisodeId) {
    return viewResponse(await request('/api/runs', { episodeId, createKey: crypto.randomUUID() }), 201);
  }
  async function turn(view: PlayerView, actionId: string, params: Params = {}) {
    return viewResponse(await request(`${path(view)}/turns`, {
      requestId: crypto.randomUUID(), expectedRevision: view.revision, stage: view.stage, actionId, params,
    }));
  }
  try {
    const session = await request('/api/session', {});
    expect(session.status).toBe(200);
    cookie = session.headers.get('set-cookie')!.split(';')[0];
    let wedding = await start('wedding');
    wedding = await turn(wedding, 'wedding_preview', { clip: 'credits', withWriter: 'true' });
    wedding = await turn(wedding, 'wedding_authorize');
    wedding = await turn(wedding, 'wedding_broadcast', { clip: 'credits' });
    let romance = await start('romance');
    const messageId = romance.romancePlay!.messageIds[0];
    romance = await turn(romance, 'romance_forward', { messageId, start: '0', end: '2', hideSender: 'true' });
    let hiss = await start('hiss');
    hiss = await turn(hiss, 'hiss_pose', { distance: '20', volume: '0', toyX: '20' });
    hiss = await turn(hiss, 'hiss_bind', { binding: 'duet', sampleEventId: hiss.hissPlay!.sampleEventId! });
    hiss = await turn(hiss, 'hiss_pose', { distance: '80', volume: '0', toyX: '70' });

    repository.close();
    repository = new SqliteRepository(filename);
    handle = createHandler({ repository, origin });
    for (const saved of [wedding, romance, hiss]) {
      expect(await viewResponse(await request(path(saved)))).toEqual(saved);
    }
    const fork = await viewResponse(await request(`${path(wedding)}/forks`, {
      checkpointId: wedding.checkpoints[1].id, forkKey: crypto.randomUUID(),
    }), 201);
    expect(fork.weddingDesk?.authorized).toBe(false);
    expect(fork.weddingDesk?.program).toBe('holding');
    expect((await viewResponse(await request(path(wedding)))).weddingDesk?.program).toBe('credits');
    const finished = await turn(hiss, 'hiss_pose', { distance: '80', volume: '90', toyX: '70' });
    expect(finished.ending?.id).toBe('hiss.duet');
    expect((await turn(wedding, 'wedding_finish')).ending?.id).toBe('wedding.credits');
    expect(romance.visibleEvents.find(event => event.kind === 'screenshot_forwarded')?.audience).toEqual(['player', 'friend']);
  } finally {
    repository.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
