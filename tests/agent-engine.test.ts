import { describe, expect, it } from 'vitest';
import type { EpisodeId, Params, PlayerView, TurnInput } from '../shared/contracts';
import { agentBrief, createRun, emptyStore, submitTurn, type GameStore, type LiveReply } from '../server/game/engine';

function start(episodeId: EpisodeId) {
  const store = emptyStore();
  return { store, view: createRun(store, episodeId, `create-${episodeId}`) };
}
function input(view: PlayerView, actionId: string, params: Params = {}, requestId = `turn-${view.revision}`): TurnInput {
  return { requestId, expectedRevision: view.revision, stage: view.stage, actionId, params };
}
function turn(store: GameStore, view: PlayerView, actionId: string, params: Params = {}, requestId?: string, live?: LiveReply) {
  return submitTurn(store, view.runId, view.branchId, input(view, actionId, params, requestId), live);
}
const message = { text: '既然是系统在值夜班，为什么不让系统来开会？', target: 'boss', channel: 'work', kind: 'speech' };

describe('live NPC replies in the engine', () => {
  it('delivers a validated live reply as a dialogue event from the addressed actor', () => {
    const { store, view } = start('office');
    const seen = view.visibleEvents.find(event => event.actorId === 'boss')!;
    const next = turn(store, view, 'free_dialogue', message, 'live-1', { actorId: 'boss', line: '系统也是要休息的嘛。', because: [seen.eventId], source: 'live' });
    const delta = next.visibleEvents.slice(view.visibleEvents.length);
    expect(delta.map(event => event.kind)).toEqual(['free_speech', 'dialogue']);
    expect(delta[1]).toMatchObject({ actorId: 'boss', actorName: '老板', text: '系统也是要休息的嘛。', channel: 'work', audience: ['player', 'boss'], source: 'live' });
    expect(delta[1].causeIds).toEqual([delta[0].eventId, seen.eventId]);
    expect(next.stage).toBe(view.stage);
    expect(next.choices).toEqual(view.choices);
    expect(next.inventory).toEqual(view.inventory);
    expect(next.presentation.consent).toBe(false);
    expect(next.visibleEvents.some(event => event.kind === 'free_input_recorded')).toBe(false);
  });

  it('ignores a reply that names another actor, runs past the line limit, or cites an event the actor never saw', () => {
    const { store, view: initial } = start('office');
    const view = turn(store, turn(store, initial, 'read_roster'), 'ask_permission');
    const privateConsent = view.visibleEvents.find(event => event.kind === 'consent_granted')!;
    expect(privateConsent.audience).toEqual(['player', 'old_lead']);
    const bossSeen = view.visibleEvents.find(event => event.actorId === 'boss')!;
    const cases: LiveReply[] = [
      { actorId: 'hr', line: '我来替他答。', because: [bossSeen.eventId], source: 'live' },
      { actorId: 'boss', line: '啊'.repeat(61), because: [bossSeen.eventId], source: 'live' },
      { actorId: 'boss', line: '我知道老组长已经同意了。', because: [privateConsent.eventId], source: 'live' },
      { actorId: 'boss', line: '   ', because: [bossSeen.eventId], source: 'live' },
    ];
    let current = view;
    for (const [index, live] of cases.entries()) {
      const before = current.visibleEvents.length;
      current = turn(store, current, 'free_dialogue', message, `bad-${index}`, live);
      const delta = current.visibleEvents.slice(before);
      expect(delta.map(event => event.kind)).toEqual(['free_speech', 'free_input_recorded']);
      expect(delta.some(event => event.source === 'live')).toBe(false);
      expect(delta.some(event => event.text.includes(privateConsent.text))).toBe(false);
    }
  });

  it('labels a prewritten fallback reply as authored, never as live', () => {
    const { store, view } = start('office');
    const next = turn(store, view, 'free_dialogue', message, 'fallback-1', { actorId: 'boss', line: '这事回头再说，先看报表。', because: [], source: 'authored' });
    const delta = next.visibleEvents.slice(view.visibleEvents.length);
    expect(delta.map(event => event.kind)).toEqual(['free_speech', 'dialogue']);
    expect(delta[1]).toMatchObject({ actorId: 'boss', text: '这事回头再说，先看报表。', source: 'authored' });
    expect(delta[1].causeIds).toEqual([delta[0].eventId]);
  });

  it('labels a rule-driven reply as rules', () => {
    const { store, view } = start('office');
    const next = turn(store, view, 'free_dialogue', message, 'rules-1', { actorId: 'boss', line: '夜班的事，报表上都有。', because: [], source: 'rules' });
    const delta = next.visibleEvents.slice(view.visibleEvents.length);
    expect(delta.map(event => event.kind)).toEqual(['free_speech', 'dialogue']);
    expect(delta[1]).toMatchObject({ actorId: 'boss', source: 'rules' });
  });

  it('briefs an agent with only the events the addressed actor has seen', () => {
    const { store, view: initial } = start('office');
    const view = turn(store, turn(store, initial, 'read_roster'), 'ask_permission');
    const privateConsent = view.visibleEvents.find(event => event.kind === 'consent_granted')!;
    const brief = agentBrief(store, view.runId, view.branchId, input(view, 'free_dialogue', message));
    expect(brief).toMatchObject({ actorId: 'boss', actorName: '老板', channel: 'work' });
    expect(brief!.knownEvents.length).toBeGreaterThan(0);
    expect(brief!.knownEvents.length).toBeLessThanOrEqual(6);
    for (const known of brief!.knownEvents) {
      const event = view.visibleEvents.find(item => item.eventId === known.eventId)!;
      expect(event.audience).toContain('boss');
      expect(known.text).toBe(event.text);
    }
    expect(brief!.knownEvents.some(known => known.eventId === privateConsent.eventId)).toBe(false);
    expect(agentBrief(store, view.runId, view.branchId, input(view, 'free_dialogue', { ...message, target: 'hr', channel: 'work' }))).toBeUndefined();
    expect(agentBrief(store, view.runId, view.branchId, input(view, 'read_roster'))).toBeUndefined();
  });
});
