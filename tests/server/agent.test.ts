import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EpisodeId, Params, PlayerView, TurnInput } from '../../shared/contracts';
import { createHandler } from '../../server/api/handler';
import { SqliteRepository } from '../../server/store/sqlite';
import type { AgentAnswer, AgentClient, AgentPrompt } from '../../server/agents';

const ORIGIN = 'https://retake.test';
const branchPath = (view: PlayerView) => `/api/runs/${view.runId}/branches/${view.branchId}`;
const message = { text: '既然是系统在值夜班，为什么不让系统来开会？', target: 'boss', channel: 'work', kind: 'speech' };
let repository: SqliteRepository;

beforeEach(() => { repository = new SqliteRepository(':memory:'); });
afterEach(() => { repository?.close(); });

function request(handle: ReturnType<typeof createHandler>, path: string, cookie = '', body?: unknown) {
  const headers = new Headers({ 'Content-Type': 'application/json', Origin: ORIGIN });
  if (cookie) headers.set('Cookie', cookie);
  return handle(new Request(`${ORIGIN}/functions/v1/app${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}
async function session(handle: ReturnType<typeof createHandler>) {
  const response = await request(handle, '/api/session', '', {});
  return response.headers.get('set-cookie')!.split(';')[0];
}
async function start(handle: ReturnType<typeof createHandler>, cookie: string, episodeId: EpisodeId) {
  const response = await request(handle, '/api/runs', cookie, { episodeId, createKey: randomUUID() });
  expect(response.status).toBe(201);
  return await response.json() as PlayerView;
}
function input(view: PlayerView, actionId: string, params: Params = {}, requestId: string = randomUUID()): TurnInput {
  return { requestId, expectedRevision: view.revision, stage: view.stage, actionId, params };
}
function fakeAgent(behaviour: (prompt: AgentPrompt) => Promise<AgentAnswer>) {
  const prompts: AgentPrompt[] = [];
  const client: AgentClient = { answer: async prompt => { prompts.push(prompt); return behaviour(prompt); } };
  return { prompts, agent: { ...client, kind: 'model' as const, timeoutMs: 6000 } };
}
const handlerWith = (agent?: ReturnType<typeof fakeAgent>['agent']) =>
  createHandler({ repository, origin: ORIGIN, now: () => Date.UTC(2026, 0, 1), agent });

describe('site mode with a configured NPC agent', () => {
  it('answers free play with a live line from the addressed actor and opens the capability', async () => {
    const { prompts, agent } = fakeAgent(async prompt => ({ move: 'deflect', line: '系统也是要休息的嘛。', because: [prompt.knownEvents[0].eventId] }));
    const handle = handlerWith(agent);
    const cookie = await session(handle);
    const view = await start(handle, cookie, 'office');
    const response = await request(handle, `${branchPath(view)}/turns`, cookie, input(view, 'free_dialogue', message));
    const body = await response.json() as PlayerView;
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatchObject({ actorId: 'boss', actorName: '老板', channel: 'work', playerText: message.text, playerKind: 'speech' });
    expect(prompts[0].goal).toContain('按期上线');
    expect(prompts[0].knownEvents.every(known => view.visibleEvents.some(event => event.eventId === known.eventId && event.audience.includes('boss')))).toBe(true);
    const delta = body.visibleEvents.slice(view.visibleEvents.length);
    expect(delta.map(event => event.kind)).toEqual(['free_speech', 'dialogue']);
    expect(delta[1]).toMatchObject({ actorId: 'boss', text: '系统也是要休息的嘛。', source: 'live' });
    expect(body.freePlay?.responseMode).toBe('live');
    expect(body.presentation.sourceLabel).toContain('实时');
    expect(body.stage).toBe(view.stage);
    expect(body.choices).toEqual(view.choices);
  });

  it('never calls the model again for a replayed request', async () => {
    const { prompts, agent } = fakeAgent(async () => ({ move: 'answer', line: '回头看报表。', because: [] }));
    const handle = handlerWith(agent);
    const cookie = await session(handle);
    const view = await start(handle, cookie, 'office');
    const first = await request(handle, `${branchPath(view)}/turns`, cookie, input(view, 'free_dialogue', message, 'replay-1'));
    const second = await request(handle, `${branchPath(view)}/turns`, cookie, input(view, 'free_dialogue', message, 'replay-1'));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect(prompts).toHaveLength(1);
  });

  it('falls back to the prewritten line when the model fails, without failing the turn', async () => {
    const { agent } = fakeAgent(async () => { throw new Error('upstream timeout'); });
    const handle = handlerWith(agent);
    const cookie = await session(handle);
    const view = await start(handle, cookie, 'office');
    const response = await request(handle, `${branchPath(view)}/turns`, cookie, input(view, 'free_dialogue', message));
    const body = await response.json() as PlayerView;
    expect(response.status).toBe(200);
    const delta = body.visibleEvents.slice(view.visibleEvents.length);
    expect(delta.map(event => event.kind)).toEqual(['free_speech', 'dialogue']);
    expect(delta[1]).toMatchObject({ actorId: 'boss', text: '这事回头再说，先看报表。', source: 'authored' });
    expect(body.visibleEvents.some(event => event.source === 'live')).toBe(false);
    expect(body.revision).toBe(view.revision + 1);
  });

  it('drops causes the actor never saw instead of citing them', async () => {
    const { prompts, agent } = fakeAgent(async () => ({ move: 'answer', line: '先看报表。', because: ['event-the-boss-never-saw'] }));
    const handle = handlerWith(agent);
    const cookie = await session(handle);
    const view = await start(handle, cookie, 'office');
    const response = await request(handle, `${branchPath(view)}/turns`, cookie, input(view, 'free_dialogue', message));
    const body = await response.json() as PlayerView;
    expect(response.status).toBe(200);
    expect(prompts).toHaveLength(1);
    const reply = body.visibleEvents.at(-1)!;
    expect(reply).toMatchObject({ kind: 'dialogue', source: 'live' });
    expect(reply.causeIds).toEqual([body.visibleEvents.at(-2)!.eventId]);
  });

  it('answers with a rule-driven line when no model is configured', async () => {
    const handle = handlerWith();
    const cookie = await session(handle);
    const view = await start(handle, cookie, 'office');
    const response = await request(handle, `${branchPath(view)}/turns`, cookie, input(view, 'free_dialogue', { ...message, text: '夜班到底谁在接？' }));
    const body = await response.json() as PlayerView;
    expect(response.status, JSON.stringify(body)).toBe(200);
    const delta = body.visibleEvents.slice(view.visibleEvents.length);
    expect(delta.map(event => event.kind)).toEqual(['free_speech', 'dialogue']);
    expect(delta[1]).toMatchObject({ actorId: 'boss', source: 'rules' });
    expect(delta[1].text).toContain('夜班');
    expect(body.freePlay?.responseMode).toBe('rules');
    expect(body.visibleEvents.some(event => event.source === 'live')).toBe(false);
    expect(body.stage).toBe(view.stage);
    expect(body.choices).toEqual(view.choices);
  });
});
