import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type EpisodeId, type Params, type PlayerView, type TurnInput } from '../shared/contracts';
import { createHandler } from '../server/api/handler';
import { SqliteRepository } from '../server/store/sqlite';
import { createRun, emptyStore, readBranch, submitTurn } from '../server/game/engine';

const ORIGIN = 'https://props.test';
const path = (view: PlayerView) => `/api/runs/${view.runId}/branches/${view.branchId}`;
const pose = (distance: number, volume = 0, toyX = 20): Params => ({ distance: String(distance), volume: String(volume), toyX: String(toyX) });
let repository: SqliteRepository;
let handle: ReturnType<typeof createHandler>;

beforeEach(() => {
  repository = new SqliteRepository(':memory:');
  handle = createHandler({ repository, origin: ORIGIN });
});
afterEach(() => repository.close());

function request(route: string, cookie: string, body?: unknown) {
  return handle(new Request(`${ORIGIN}/functions/v1/app${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Origin: ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}
async function json<T = PlayerView>(pending: Promise<Response>, status = 200): Promise<T> {
  const response = await pending;
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return body as T;
}
async function session() {
  const response = await request('/api/session', '', {});
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie')!.split(';')[0];
}
async function start(cookie: string, episodeId: EpisodeId) {
  return json(request('/api/runs', cookie, { episodeId, createKey: randomUUID() }), 201);
}
function input(view: PlayerView, actionId: string, params: Params = {}, requestId: string = randomUUID()): TurnInput {
  return { requestId, expectedRevision: view.revision, stage: view.stage, actionId, params };
}
function turn(cookie: string, view: PlayerView, actionId: string, params: Params = {}) {
  return json(request(`${path(view)}/turns`, cookie, input(view, actionId, params)));
}
function fork(cookie: string, view: PlayerView, index: number) {
  return json(request(`${path(view)}/forks`, cookie, { checkpointId: view.checkpoints[index].id, forkKey: randomUUID() }), 201);
}
async function record(cookie: string, view: PlayerView) {
  const hash = createHash('sha256').update(cookie.slice(cookie.indexOf('=') + 1)).digest('hex');
  const saved = await repository.findRun(hash, view.runId);
  expect(saved).not.toBeNull();
  return saved!;
}
async function reject(cookie: string, view: PlayerView, actionId: string, params: Params = {}, status = 422) {
  const before = await record(cookie, view);
  const body = await json<{ code: string }>(request(`${path(view)}/turns`, cookie, input(view, actionId, params)), status);
  expect(body.code).toBe(status === 409 ? 'VERSION_CONFLICT' : 'ACTION_UNAVAILABLE');
  expect(await record(cookie, view)).toEqual(before);
}
async function refreshed(cookie: string, view: PlayerView) {
  const before = await record(cookie, view);
  handle = createHandler({ repository, origin: ORIGIN });
  expect(await json(request(path(view), cookie))).toEqual(view);
  expect(await record(cookie, view)).toEqual(before);
}
function causal(view: PlayerView) {
  const seen = new Set<string>();
  for (const event of view.visibleEvents) {
    expect(event.audience).toContain('player');
    expect(['rules', 'authored']).toContain(event.source);
    for (const id of event.causeIds) expect(seen.has(id), `${event.kind} missing ${id}`).toBe(true);
    expect(seen.has(event.eventId)).toBe(false);
    seen.add(event.eventId);
  }
  expect(view).not.toHaveProperty('freePlay');
}
function forwardParams(view: PlayerView, patch: Params = {}): Params {
  return { messageId: view.romancePlay!.messageIds[0], start: '0', end: '2', hideSender: 'true', ...patch };
}

describe('wedding control desk through handler and SQLite', () => {
  it('keeps repeated previews private and requires a current shared credits preview for scoped authorization', async () => {
    const cookie = await session();
    let view = await start(cookie, 'wedding');
    expect(view.weddingDesk).toEqual({ preview: null, previewWithWriter: false, authorized: false, program: 'holding' });
    await reject(cookie, view, 'wedding_authorize');
    await reject(cookie, view, 'wedding_finish');
    for (const [clip, withWriter] of [['photos', 'false'], ['original', 'true'], ['credits', 'false'], ['credits', 'true'], ['credits', 'true']]) {
      const previous = view;
      view = await turn(cookie, view, 'wedding_preview', { clip, withWriter });
      expect(view).toMatchObject({ stage: 1, status: 'ready', ending: null, revision: previous.revision + 1 });
      expect(view.weddingDesk).toEqual({ preview: clip, previewWithWriter: withWriter === 'true', authorized: false, program: 'holding' });
      const delta = view.visibleEvents.slice(previous.visibleEvents.length);
      expect(delta).toHaveLength(1);
      expect(delta[0].audience).toEqual(withWriter === 'true' ? ['player', 'writer'] : ['player']);
      expect(delta[0].channel).toBe(withWriter === 'true' ? 'private' : 'local');
      if (clip !== 'credits' || withWriter === 'false') await reject(cookie, view, 'wedding_authorize');
    }
    expect(view.inventory.map(item => item.id)).toContain('missing_credit');
    view = await turn(cookie, view, 'wedding_authorize');
    const consent = view.visibleEvents.at(-1)!;
    expect(consent).toMatchObject({ kind: 'consent_granted', actorId: 'writer', source: 'authored', audience: ['player', 'writer'], channel: 'private' });
    expect(consent.text).toContain('不是任何其他发言的许可');
    expect(view.presentation).toMatchObject({ consent: true, consent_granted: true, consentEventId: consent.eventId, creditsUpdated: false });
    expect(view.weddingDesk?.authorized).toBe(true);
    expect(view.visibleEvents.filter(event => event.channel === 'screen')).toEqual([]);
    expect(view.stage).toBe(1);
    causal(view);
    await refreshed(cookie, view);
  });

  it.each(['photos', 'original'] as const)('broadcasts %s without private permission, then stops without changing the preview', async clip => {
    const cookie = await session();
    let view = await start(cookie, 'wedding');
    await reject(cookie, view, 'wedding_broadcast', { clip });
    view = await turn(cookie, view, 'wedding_preview', { clip, withWriter: 'false' });
    const preview = view.visibleEvents.at(-1)!;
    view = await turn(cookie, view, 'wedding_broadcast', { clip });
    expect(view).toMatchObject({ stage: 1, status: 'ready', ending: null, weddingDesk: { program: clip, authorized: false } });
    const screened = view.visibleEvents.at(-1)!;
    expect(screened).toMatchObject({ channel: 'screen', source: 'rules', causeIds: [] });
    expect(screened.audience).toContain('guests');
    expect(screened.text).not.toContain(preview.text);
    expect(view.presentation.screen).toBe(clip);
    const stopped = await turn(cookie, view, 'wedding_stop');
    expect(stopped.weddingDesk).toEqual({ ...view.weddingDesk, program: 'holding' });
    expect(stopped.presentation.screen).toBe('waiting');
    await reject(cookie, stopped, 'wedding_finish');
    view = await turn(cookie, stopped, 'wedding_broadcast', { clip });
    if (clip === 'original') {
      view = await turn(cookie, view, 'wedding_finish');
      expect(view.ending?.id).toBe('wedding.on_time');
      expect(view.presentation.handoverGreen).toBe(true);
      for (const [action, params] of [
        ['wedding_preview', { clip: 'credits', withWriter: 'true' }], ['wedding_authorize', {}],
        ['wedding_broadcast', { clip }], ['wedding_stop', {}], ['wedding_revoke', {}], ['wedding_finish', {}],
      ] as [string, Params][]) await reject(cookie, view, action, params);
    } else await reject(cookie, view, 'wedding_finish');
    causal(view);
    await refreshed(cookie, view);
  });

  it('broadcasts only the authorized clip and revokes future permission without erasing public facts', async () => {
    const cookie = await session();
    let view = await start(cookie, 'wedding');
    view = await turn(cookie, view, 'wedding_preview', { clip: 'credits', withWriter: 'true' });
    await reject(cookie, view, 'wedding_broadcast', { clip: 'credits' });
    view = await turn(cookie, view, 'wedding_authorize');
    const privateIds = view.visibleEvents.filter(event => event.channel === 'private').map(event => event.eventId);
    view = await turn(cookie, view, 'wedding_broadcast', { clip: 'credits' });
    const publicEvent = view.visibleEvents.at(-1)!;
    expect(publicEvent).toMatchObject({ kind: 'credits_updated', channel: 'screen', text: '大屏播放：新片尾：编剧 林禾。', causeIds: [] });
    expect(privateIds.some(id => publicEvent.causeIds.includes(id))).toBe(false);
    expect(view).toMatchObject({ stage: 1, status: 'ready', presentation: { screen: 'updated_credits', creditsUpdated: true }, weddingDesk: { program: 'credits', authorized: true } });
    view = await turn(cookie, view, 'wedding_revoke');
    expect(view.weddingDesk).toEqual({ preview: 'credits', previewWithWriter: true, authorized: false, program: 'holding' });
    expect(view.presentation).toMatchObject({ consent: false, consent_granted: false, consentEventId: '', creditsUpdated: true, credits_updated: true });
    expect(view.inventory.map(item => item.id)).not.toContain('consent_granted');
    expect(view.visibleEvents.find(event => event.eventId === publicEvent.eventId)).toEqual(publicEvent);
    expect(view.visibleEvents.at(-1)?.text).toContain('不能收回');
    await reject(cookie, view, 'wedding_broadcast', { clip: 'credits' });
    await reject(cookie, view, 'wedding_finish');
    view = await turn(cookie, view, 'wedding_authorize');
    view = await turn(cookie, view, 'wedding_preview', { clip: 'photos', withWriter: 'false' });
    await reject(cookie, view, 'wedding_broadcast', { clip: 'credits' });
    view = await turn(cookie, view, 'wedding_preview', { clip: 'credits', withWriter: 'false' });
    view = await turn(cookie, view, 'wedding_broadcast', { clip: 'credits' });
    view = await turn(cookie, view, 'wedding_finish');
    expect(view.ending?.id).toBe('wedding.credits');
    causal(view);
    await refreshed(cookie, view);
  });

  it.each(['preview_tail', 'hold_photos', 'play_intro'] as const)('synchronizes %s, private_preview and lend_laptop with the desk', async opening => {
    const cookie = await session();
    let view = await start(cookie, 'wedding');
    view = await turn(cookie, view, opening);
    const program = opening === 'hold_photos' ? 'photos' : opening === 'play_intro' ? 'intro' : 'holding';
    expect(view.weddingDesk?.program).toBe(program);
    if (opening === 'preview_tail') expect(view.weddingDesk).toMatchObject({ preview: 'original', previewWithWriter: false });
    view = await turn(cookie, view, 'private_preview');
    expect(view.weddingDesk).toEqual({ preview: 'credits', previewWithWriter: true, authorized: true, program });
    view = await turn(cookie, view, 'lend_laptop');
    expect(view.weddingDesk).toMatchObject({ program: 'credits', authorized: true });
    expect(view.ending?.id).toBe('wedding.credits');
  });

  it('keeps private legacy previews off the current screen and removes legacy permission after revocation', async () => {
    const cookie = await session();
    let view = await start(cookie, 'wedding');
    view = await turn(cookie, view, 'wedding_preview', { clip: 'photos', withWriter: 'false' });
    view = await turn(cookie, view, 'wedding_broadcast', { clip: 'photos' });
    view = await turn(cookie, view, 'preview_tail');
    expect(view.weddingDesk).toMatchObject({ preview: 'original', program: 'photos' });
    expect(view.presentation.screen).toBe('photos');
    view = await turn(cookie, view, 'private_preview');
    expect(view.choices.map(choice => choice.actionId)).toContain('lend_laptop');
    view = await turn(cookie, view, 'wedding_revoke');
    expect(view.weddingDesk?.program).toBe('photos');
    expect(view.choices.map(choice => choice.actionId)).not.toContain('lend_laptop');
    await reject(cookie, view, 'lend_laptop');
    view = await turn(cookie, view, 'play_original');
    expect(view.weddingDesk).toMatchObject({ program: 'original', authorized: false });
    expect(view.ending?.id).toBe('wedding.on_time');
  });

  it('restores only checkpoint permissions and cannot inherit a future grant or resurrect a revoked grant', async () => {
    const cookie = await session();
    let view = await start(cookie, 'wedding');
    view = await turn(cookie, view, 'wedding_preview', { clip: 'credits', withWriter: 'true' });
    const previewOnly = view;
    view = await turn(cookie, view, 'wedding_authorize');
    const granted = view;
    view = await turn(cookie, view, 'wedding_revoke');
    view = await turn(cookie, view, 'wedding_stop');
    const beforeGrant = await fork(cookie, view, 1);
    expect(beforeGrant.weddingDesk).toEqual(previewOnly.weddingDesk);
    expect(beforeGrant.visibleEvents).toEqual(previewOnly.visibleEvents);
    await reject(cookie, beforeGrant, 'wedding_broadcast', { clip: 'credits' });
    const beforeRevoke = await fork(cookie, view, 2);
    expect(beforeRevoke.weddingDesk).toEqual(granted.weddingDesk);
    const afterRevoke = await fork(cookie, view, 3);
    expect(afterRevoke.weddingDesk?.authorized).toBe(false);
    expect(afterRevoke.inventory.map(item => item.id)).not.toContain('consent_granted');
    await reject(cookie, afterRevoke, 'wedding_broadcast', { clip: 'credits' });
    const broadcast = await turn(cookie, beforeRevoke, 'wedding_broadcast', { clip: 'credits' });
    expect(broadcast.weddingDesk?.program).toBe('credits');
    const old = await json(request(path(view), cookie));
    expect(old.weddingDesk).toEqual(view.weddingDesk);
    expect(old.visibleEvents).toEqual(view.visibleEvents);
  });

  it('rejects forged controls, missing fields and invalid flags atomically', async () => {
    const cookie = await session();
    const view = await start(cookie, 'wedding');
    for (const params of [
      {}, { clip: 'credits' }, { clip: 'intro', withWriter: 'true' }, { clip: 'original', withWriter: 'yes' },
      { clip: 'credits', withWriter: 'true', authorized: 'true' },
    ] as Params[]) await reject(cookie, view, 'wedding_preview', params);
    for (const action of ['wedding_authorize', 'wedding_stop', 'wedding_revoke', 'wedding_finish']) {
      await reject(cookie, view, action, { consent: 'true' });
    }
    await reject(cookie, view, 'wedding_broadcast', { clip: 'holding' });
    await reject(cookie, view, 'wedding_unknown');
  });
});

describe('romance crop delivery through handler and SQLite', () => {
  it('sends only the selected text and optional window label, with a local receipt and scoped authored feedback', async () => {
    const cookie = await session();
    let view = await start(cookie, 'romance');
    expect(view.romancePlay?.messageIds).toEqual(view.visibleEvents.map(event => event.eventId));
    const original = view.visibleEvents.find(event => event.channel === 'coach')!;
    const text = Array.from(original.text).slice(14, 18).join('');
    view = await turn(cookie, view, 'romance_forward', forwardParams(view, { messageId: original.eventId, start: '14', end: '18' }));
    const delivered = view.visibleEvents.filter(event => event.audience.includes('friend'));
    expect(delivered.map(event => event.kind)).toEqual(['screenshot_forwarded', 'dialogue']);
    expect(delivered[0]).toMatchObject({ actorId: 'player', channel: 'friend', source: 'rules', text: `窗口名：已遮住\n${text}`, causeIds: [] });
    expect(delivered[1]).toMatchObject({ actorId: 'friend', source: 'authored', causeIds: [delivered[0].eventId] });
    for (const secret of [original.text, original.eventId, '退堂鼓', '汽水', 'coach', '上周四']) expect(JSON.stringify(delivered)).not.toContain(secret);
    expect(view.visibleEvents.at(-1)).toMatchObject({ kind: 'screenshot_receipt', audience: ['player'], channel: 'local', causeIds: [delivered[0].eventId, original.eventId] });
    expect(view).toMatchObject({ stage: 1, status: 'ready', ending: null, presentation: { message_forwarded: true, friendReceivedEventId: delivered[0].eventId } });
    expect(view.inventory.map(item => item.id)).toContain('message_forwarded');
    const next = await turn(cookie, view, 'romance_forward', forwardParams(view, { messageId: original.eventId, hideSender: 'false' }));
    expect(next.visibleEvents.find(event => event.kind === 'screenshot_forwarded' && event.eventId !== delivered[0].eventId)?.text).toBe('窗口名：退堂鼓\n今天');
    expect(next.romancePlay).toEqual(view.romancePlay);
    causal(next);
    await refreshed(cookie, next);
  });

  it('bases Thursday feedback solely on the crop and keeps the legacy disclosure aware of forwarding', async () => {
    const cookie = await session();
    let view = await start(cookie, 'romance');
    view = await turn(cookie, view, 'open_chats');
    view = await turn(cookie, view, 'compare_thursday');
    const message = view.visibleEvents.find(event => event.actorId === 'soda' && event.channel === 'coach' && event.text.startsWith('上周四'))!;
    view = await turn(cookie, view, 'romance_forward', forwardParams(view, { messageId: message.eventId, start: '0', end: '3' }));
    expect(view.visibleEvents.at(-2)?.text).toContain('这段写了“上周四”');
    const length = Array.from(message.text).length;
    view = await turn(cookie, view, 'romance_forward', forwardParams(view, { messageId: message.eventId, start: '13', end: String(length) }));
    expect(view.visibleEvents.at(-2)?.text).not.toContain('上周四');
    expect(view).toMatchObject({ stage: 3, status: 'ready' });
    const beforeEnd = view;
    view = await turn(cookie, view, 'disclose_forwarding');
    expect(view.visibleEvents.slice(beforeEnd.visibleEvents.length).find(event => event.kind === 'forwarding_disclosed')?.text).toContain('也把一段预览发给阿圆');
    expect(view.ending?.id).toBe('romance.tomorrow');
    await reject(cookie, view, 'romance_forward', forwardParams(view));
  });

  it('slices Unicode codepoints rather than UTF-16 units and preserves exact selected whitespace', async () => {
    const cookie = await session();
    let view = await start(cookie, 'romance');
    const saved = await record(cookie, view);
    const message = saved.document.runs[view.runId].branches[view.branchId].state.visibleEvents[0];
    message.text = '私𠮷 文𠮷末尾不可见';
    expect(await repository.compareAndSetRun({ ...saved, version: saved.version + 1 }, saved.version)).toBe(true);
    view = await json(request(path(view), cookie));
    view = await turn(cookie, view, 'romance_forward', forwardParams(view, { messageId: message.eventId, start: '1', end: '5' }));
    expect(view.visibleEvents.find(event => event.kind === 'screenshot_forwarded')?.text).toBe('窗口名：已遮住\n𠮷 文𠮷');
    expect(JSON.stringify(view.visibleEvents.filter(event => event.audience.includes('friend')))).not.toContain('末尾不可见');
    await reject(cookie, view, 'romance_forward', forwardParams(view, { end: String(message.text.length) }));
    await refreshed(cookie, view);
  });

  it('rejects foreign runs, drafts, local logs, future and sibling-branch messages', async () => {
    const cookie = await session();
    const initial = await start(cookie, 'romance');
    const foreign = await start(cookie, 'romance');
    await reject(cookie, initial, 'romance_forward', forwardParams(foreign));
    let view = await turn(cookie, initial, 'open_chats');
    const futureMessage = view.visibleEvents.find(event => event.actorId === 'soda' && event.text.startsWith('上周三'))!;
    view = await turn(cookie, view, 'find_draft');
    const draft = view.visibleEvents.find(event => event.kind === 'draft_found')!;
    const local = view.visibleEvents.find(event => event.kind === 'chats_opened')!;
    expect(view.romancePlay?.messageIds).not.toContain(draft.eventId);
    for (const messageId of [draft.eventId, local.eventId, randomUUID()]) {
      await reject(cookie, view, 'romance_forward', forwardParams(view, { messageId }));
    }
    const rewind = await fork(cookie, view, 0);
    expect(rewind.romancePlay).toEqual(initial.romancePlay);
    await reject(cookie, rewind, 'romance_forward', forwardParams(rewind, { messageId: futureMessage.eventId }));
    const sibling = await turn(cookie, rewind, 'open_chats');
    await reject(cookie, sibling, 'romance_forward', forwardParams(sibling, { messageId: futureMessage.eventId }));
    const allowed = await turn(cookie, sibling, 'romance_forward', forwardParams(initial));
    expect(allowed.stage).toBe(2);
    const original = await json(request(path(view), cookie));
    expect(original.presentation.message_forwarded).toBeUndefined();
    expect(original.visibleEvents).toEqual(view.visibleEvents);
  });

  it('rejects empty, reversed, out-of-range, noninteger and forged crop parameters atomically', async () => {
    const cookie = await session();
    const view = await start(cookie, 'romance');
    for (const patch of [
      { start: '-1' }, { start: '0.5' }, { start: 'NaN' }, { start: '' }, { start: ' 0' }, { start: '1e0' },
      { start: '2', end: '2' }, { start: '2', end: '1' }, { end: '999' }, { end: '9007199254740993' },
      { hideSender: 'yes' }, { target: 'soda' }, { channel: 'coach' }, { text: '伪造的裁片' }, { messageId: 'local' },
    ] as Params[]) await reject(cookie, view, 'romance_forward', forwardParams(view, patch));
    for (const field of ['messageId', 'start', 'end', 'hideSender']) {
      const params = forwardParams(view); delete params[field];
      await reject(cookie, view, 'romance_forward', params);
    }
  });
});

describe('deterministic hiss props through handler and SQLite', () => {
  it.each(['back', 'cover', 'duet'] as const)('%s only fires on a new hiss after binding, not continued hissing or reads', async binding => {
    const cookie = await session();
    let view = await start(cookie, 'hiss');
    expect(view.hissPlay).toEqual({ distance: 70, volume: 0, toyX: 20, mood: 'calm', sampleEventId: null, binding: null, armed: false });
    await reject(cookie, view, 'hiss_pose', pose(70));
    view = await turn(cookie, view, 'hiss_pose', pose(30));
    const sampleEventId = view.hissPlay!.sampleEventId!;
    expect(view).toMatchObject({ stage: 1, status: 'ready', presentation: { hissCount: 1 }, hissPlay: { mood: 'hissing' } });
    view = await turn(cookie, view, 'hiss_bind', { binding, sampleEventId });
    expect(view).toMatchObject({ stage: 1, status: 'ready', presentation: { binding, armed: true, sample: 'cat_hiss', sampleEventId, armedHissCount: 1 }, hissPlay: { binding, armed: true, sampleEventId } });
    expect(view.visibleEvents.slice(-3).map(event => event.kind)).toEqual(['sample_captured', 'shortcut_bound', 'shortcut_armed']);
    expect(view.visibleEvents.some(event => event.kind === 'shortcut_fired')).toBe(false);
    view = await turn(cookie, view, 'hiss_pose', pose(20, 80, 80));
    expect(view).toMatchObject({ status: 'ready', presentation: { hissCount: 1 }, hissPlay: { mood: 'hissing', sampleEventId, armed: true } });
    await reject(cookie, view, 'hiss_pose', pose(20, 80, 80));
    await refreshed(cookie, view);
    view = await turn(cookie, view, 'hiss_pose', pose(70));
    expect(view.hissPlay?.mood).toBe('calm');
    const before = view;
    view = await turn(cookie, view, 'hiss_pose', pose(100, 70, 100));
    expect(view).toMatchObject({ stage: 1, status: 'ended', presentation: { hissCount: 2, armed: false, binding }, ending: { id: `hiss.${binding}` }, hissPlay: { distance: 100, volume: 70, toyX: 100, mood: 'hissing', binding, armed: false } });
    const newHiss = view.visibleEvents.slice(before.visibleEvents.length).find(event => event.kind === 'hiss_emitted')!;
    expect(view.hissPlay?.sampleEventId).toBe(newHiss.eventId);
    expect(newHiss.eventId).not.toBe(sampleEventId);
    const fired = view.visibleEvents.find(event => event.kind === 'shortcut_fired')!;
    expect(fired.causeIds).toContain(newHiss.eventId);
    expect(fired.causeIds).not.toContain(sampleEventId);
    expect(view.presentation.exportLastGesture).toBe('距离 100 / 音量 70 / 玩具 100');
    expect(view.presentation.exportPlayerSpoke).toBe(false);
    expect(view.visibleEvents.filter(event => ['hiss_pose_changed', 'cat_mood', 'hiss_emitted', 'shortcut_fired'].includes(event.kind)).every(event => event.source === 'rules')).toBe(true);
    for (const action of ['hiss_pose', 'hiss_bind']) await reject(cookie, view, action, action === 'hiss_pose' ? pose(70) : { binding, sampleEventId });
    causal(view);
    await refreshed(cookie, view);
  });

  it('uses inclusive distance, volume and toy thresholds without stage advancement', async () => {
    const cookie = await session();
    let view = await start(cookie, 'hiss');
    for (const [distance, volume, toyX, mood, count] of [
      [60, 0, 20, 'watching', 0], [61, 0, 20, 'calm', 0], [31, 69, 59, 'watching', 0],
      [31, 69, 60, 'calm', 0], [30, 0, 100, 'hissing', 1], [0, 0, 100, 'hissing', 1],
      [100, 69, 0, 'calm', 1], [100, 70, 0, 'hissing', 2], [100, 100, 100, 'hissing', 2],
    ] as const) {
      view = await turn(cookie, view, 'hiss_pose', pose(distance, volume, toyX));
      expect(view).toMatchObject({ stage: 1, status: 'ready', ending: null, hissPlay: { distance, volume, toyX, mood }, presentation: { hissCount: count } });
    }
    await refreshed(cookie, view);
  });

  it('can rebind in every ready stage and synchronizes legacy player_word mismatch and endings', async () => {
    const cookie = await session();
    let view = await start(cookie, 'hiss');
    view = await turn(cookie, view, 'hiss_pose', pose(30));
    view = await turn(cookie, view, 'hiss_bind', { binding: 'back', sampleEventId: view.hissPlay!.sampleEventId! });
    view = await turn(cookie, view, 'hiss_bind', { binding: 'duet', sampleEventId: view.hissPlay!.sampleEventId! });
    expect(view).toMatchObject({ stage: 1, status: 'ready', presentation: { binding: 'duet' }, hissPlay: { binding: 'duet' } });
    const stage1 = await turn(cookie, view, 'hiss_back');
    expect(stage1.ending?.id).toBe('hiss.duet');
    view = await start(cookie, 'hiss');
    view = await turn(cookie, view, 'step_back');
    view = await turn(cookie, view, 'hiss_bind', { binding: 'cover', sampleEventId: view.hissPlay!.sampleEventId! });
    expect(view.stage).toBe(2);
    view = await turn(cookie, view, 'bind_duet', { sample: 'player_word' });
    expect(view).toMatchObject({ stage: 3, hissPlay: { binding: 'duet', armed: true }, presentation: { binding: 'duet', armed: true } });
    view = await turn(cookie, view, 'move_aside');
    expect(view).toMatchObject({ stage: 2, hissPlay: { binding: 'duet', armed: false }, presentation: { armed: false } });
    view = await turn(cookie, view, 'bind_cover');
    view = await turn(cookie, view, 'hiss_bind', { binding: 'back', sampleEventId: view.hissPlay!.sampleEventId! });
    expect(view.stage).toBe(3);
    view = await turn(cookie, view, 'bow');
    expect(view).toMatchObject({ ending: { id: 'hiss.back' }, hissPlay: { binding: 'back', armed: false }, presentation: { binding: 'back', armed: false } });
    causal(view);
  });

  it('rejects foreign, future and non-hiss samples and isolates armed state on rewind', async () => {
    const cookie = await session();
    const initial = await start(cookie, 'hiss');
    const foreign = await turn(cookie, await start(cookie, 'hiss'), 'hiss_pose', pose(30));
    for (const sampleEventId of [foreign.hissPlay!.sampleEventId!, initial.visibleEvents[0].eventId, randomUUID()]) {
      await reject(cookie, initial, 'hiss_bind', { binding: 'back', sampleEventId });
    }
    let view = await turn(cookie, initial, 'hiss_pose', pose(30));
    const sample = view.hissPlay!.sampleEventId!;
    view = await turn(cookie, view, 'hiss_bind', { binding: 'cover', sampleEventId: sample });
    view = await turn(cookie, view, 'hiss_pose', pose(70));
    view = await turn(cookie, view, 'hiss_pose', pose(30));
    const future = view.hissPlay!.sampleEventId!;
    const rewind = await fork(cookie, view, 0);
    expect(rewind.hissPlay).toEqual(initial.hissPlay);
    await reject(cookie, rewind, 'hiss_bind', { binding: 'back', sampleEventId: sample });
    const beforeBinding = await fork(cookie, view, 1);
    expect(beforeBinding.hissPlay).toMatchObject({ sampleEventId: sample, binding: null, armed: false });
    await reject(cookie, beforeBinding, 'hiss_bind', { binding: 'back', sampleEventId: future });
    const rebound = await turn(cookie, beforeBinding, 'hiss_bind', { binding: 'back', sampleEventId: sample });
    expect(rebound.hissPlay).toMatchObject({ binding: 'back', armed: true });
    const old = await json(request(path(view), cookie));
    expect(old.hissPlay).toEqual(view.hissPlay);
    expect(old.ending?.id).toBe('hiss.cover');
  });

  it('rejects noninteger poses, out-of-bounds fields, forged reactions and invalid bindings atomically', async () => {
    const cookie = await session();
    const view = await start(cookie, 'hiss');
    for (const field of ['distance', 'volume', 'toyX']) for (const value of ['-1', '101', '1.5', 'NaN', 'Infinity', '', ' ', '1e1', '0x10']) {
      await reject(cookie, view, 'hiss_pose', { ...pose(30), [field]: value });
    }
    for (const params of [{ distance: '30', volume: '0' }, { ...pose(30), mood: 'calm' }, { ...pose(30), armed: 'true' }]) {
      await reject(cookie, view, 'hiss_pose', params as Params);
    }
    const sampled = await turn(cookie, view, 'hiss_pose', pose(30));
    const binding = { binding: 'back', sampleEventId: sampled.hissPlay!.sampleEventId! };
    for (const params of [{ ...binding, binding: 'microphone' }, { ...binding, sample: 'cat_hiss' }, { binding: 'back' }, { sampleEventId: binding.sampleEventId }]) {
      await reject(cookie, sampled, 'hiss_bind', params as Params);
    }
  });
});

describe('prop controls reuse transaction, projection and permission boundaries', () => {
  it.each(['wedding', 'romance', 'hiss'] as const)('%s commits once, replays receipts, rejects stale/conflicting requests and isolates visitors', async episode => {
    const cookie = await session(), intruder = await session();
    const initial = await start(cookie, episode);
    const action = episode === 'wedding' ? 'wedding_preview' : episode === 'romance' ? 'romance_forward' : 'hiss_pose';
    const params = episode === 'wedding' ? { clip: 'credits', withWriter: 'true' } : episode === 'romance' ? forwardParams(initial) : pose(30);
    const body = input(initial, action, params, 'once');
    const responses = await Promise.all([request(`${path(initial)}/turns`, cookie, body), request(`${path(initial)}/turns`, cookie, body)]);
    const first = await json(Promise.resolve(responses[0]));
    expect(await json(Promise.resolve(responses[1]))).toEqual(first);
    expect((await record(cookie, first)).version).toBe(1);
    expect(first.checkpoints).toHaveLength(1);
    const later = await turn(cookie, first, episode === 'wedding' ? 'wedding_stop' : action,
      episode === 'wedding' ? {} : episode === 'romance' ? forwardParams(first, { hideSender: 'false' }) : pose(70));
    const before = await record(cookie, later);
    const reordered = Object.fromEntries(Object.entries(params).reverse());
    expect(await json(request(`${path(later)}/turns`, cookie, { ...body, params: reordered }))).toEqual(first);
    expect(await json(request(`${path(later)}/turns/once`, cookie))).toEqual(first);
    expect(await json(request(`${path(later)}/turns/once/fallback`, cookie, {}))).toEqual(first);
    await json(request(`${path(later)}/turns`, cookie, { ...body, expectedRevision: later.revision }), 409);
    await reject(cookie, initial, action, params, 409);
    for (const [route, data] of [
      [path(later), undefined], [`${path(later)}/turns/once`, undefined],
      [`${path(later)}/turns`, input(later, action, params)],
      [`${path(later)}/forks`, { checkpointId: later.checkpoints[0].id, forkKey: 'forbidden' }],
    ] as const) await json(request(route, intruder, data), 404);
    expect(await record(cookie, later)).toEqual(before);
    await refreshed(cookie, later);
    const rewind = await fork(cookie, later, 0);
    expect(rewind.visibleEvents).toEqual(initial.visibleEvents);
    expect(rewind.weddingDesk).toEqual(initial.weddingDesk);
    expect(rewind.romancePlay).toEqual(initial.romancePlay);
    expect(rewind.hissPlay).toEqual(initial.hissPlay);
    await json(request(`${path(rewind)}/turns/once`, cookie), 404);
    causal(later);
  });

  it.each(['office', 'reply'] as const)('%s never accepts controls for other episodes', async episode => {
    const cookie = await session();
    const view = await start(cookie, episode);
    expect(view.weddingDesk).toBeUndefined();
    expect(view.romancePlay).toBeUndefined();
    expect(view.hissPlay).toBeUndefined();
    for (const [action, params] of [
      ['wedding_preview', { clip: 'photos', withWriter: 'false' }], ['wedding_authorize', {}],
      ['wedding_broadcast', { clip: 'photos' }], ['wedding_stop', {}], ['wedding_revoke', {}], ['wedding_finish', {}],
      ['romance_forward', { messageId: view.visibleEvents[0].eventId, start: '0', end: '1', hideSender: 'true' }],
      ['hiss_pose', pose(30)], ['hiss_bind', { binding: 'back', sampleEventId: view.visibleEvents[0].eventId }],
    ] as [string, Params][]) await reject(cookie, view, action, params);
  });

  it('derives message references from delivered authored events rather than cached capabilities and rejects pending controls', () => {
    const store = emptyStore();
    const view = createRun(store, 'romance', 'projection');
    const state = store.runs[view.runId].branches[view.branchId].state;
    const original = state.visibleEvents[0];
    state.visibleEvents.push(
      { ...original, eventId: 'draft', kind: 'draft_found' },
      { ...original, eventId: 'local', channel: 'local' },
      { ...original, eventId: 'hidden', audience: ['soda'] },
      { ...original, eventId: 'echo', source: 'rules' },
      { ...original, eventId: 'player', actorId: 'player' },
    );
    state.romancePlay = { messageIds: ['draft', 'local', 'future'] };
    const before = JSON.stringify(store);
    const projected = readBranch(store, view.runId, view.branchId);
    expect(projected.romancePlay).toEqual(view.romancePlay);
    expect(JSON.stringify(store)).toBe(before);
    for (const messageId of ['draft', 'local', 'hidden', 'echo', 'player', 'future']) {
      expect(() => submitTurn(store, view.runId, view.branchId, input(view, 'romance_forward', forwardParams(view, { messageId })))).toThrow();
      expect(JSON.stringify(store)).toBe(before);
    }
    state.status = 'pending';
    const pending = JSON.stringify(store);
    expect(() => submitTurn(store, view.runId, view.branchId, input(view, 'romance_forward', forwardParams(view)))).toThrow();
    expect(JSON.stringify(store)).toBe(pending);
  });
});
