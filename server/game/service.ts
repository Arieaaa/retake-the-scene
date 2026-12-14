import { episodes } from '../../content/episodes';
import { GameError, SCRIPT_VERSION, type EpisodeId, type PlayerView, type TurnInput } from '../../shared/contracts';
import { agentBrief, createRun, emptyStore, forkBranch, readBranch, submitTurn, type GameStore, type LiveReply } from './engine';
import { roleFor, type AgentPrompt, type ConfiguredAgent } from '../agents';
import type { GameRepository, RunRecord, VisitorRecord } from '../store/repository';

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const MAX_BRANCHES = 16;
const MAX_TURNS = 64;
const absent = () => new GameError('NOT_FOUND', '找不到这场演出，或当前访客无权访问。', false, 404);
const conflict = () => new GameError('VERSION_CONFLICT', '舞台已变化，请读取最新状态后重试。', true, 409);

function present(view: PlayerView, agentConfigured: boolean): PlayerView {
  return {
    runId: view.runId, branchId: view.branchId, episodeId: view.episodeId, scriptVersion: view.scriptVersion,
    revision: view.revision, stage: view.stage, status: view.status,
    scene: { ...view.scene, kicker: view.scene.kicker.replace('作者预演', '编剧预写') },
    choices: view.choices, visibleEvents: view.visibleEvents, inventory: view.inventory,
    checkpoints: view.checkpoints, branches: view.branches, activeRequest: null, ending: view.ending,
    presentation: { ...view.presentation, mode: 'site', sourceLabel: `服务端存档 · ${agentConfigured ? '实时 NPC + 编剧预写' : '编剧预写（非实时 NPC）'}` },
    // Free play is only offered when an agent can actually answer; otherwise the client keeps the scripted path.
    ...(agentConfigured && view.freePlay ? { freePlay: { ...view.freePlay, responseMode: 'live' as const } } : {}),
    ...(view.wordPlay ? { wordPlay: view.wordPlay } : {}),
    ...(view.weddingDesk ? { weddingDesk: view.weddingDesk } : {}),
    ...(view.romancePlay ? { romancePlay: view.romancePlay } : {}),
    ...(view.hissPlay ? { hissPlay: view.hissPlay } : {}),
  };
}

function enforceCapacity(document: GameStore) {
  if (Object.values(document.runs).some(run => Object.keys(run.branches).length > MAX_BRANCHES
    || Object.values(run.branches).some(branch => Object.keys(branch.requests).length > MAX_TURNS))
    || new TextEncoder().encode(JSON.stringify(document)).byteLength > MAX_DOCUMENT_BYTES) {
    throw new GameError('SAVE_LIMIT', '本局已达到存档容量，请回片单另开一局；已有记录仍可回看。', false, 429);
  }
}

export class GameService {
  constructor(private repository: GameRepository, private now = Date.now, private agent?: ConfiguredAgent) {}
  private readonly inFlight = new Set<string>();
  private day = '';
  private dayCount = 0;

  catalog() { return structuredClone(episodes); }

  private async owned(owner: VisitorRecord, id: string): Promise<RunRecord> {
    const record = await this.repository.findRun(owner.tokenHash, id);
    if (!record || record.expiresAt <= this.now() || owner.expiresAt <= this.now()) throw absent();
    const run = record.document.runs[id];
    if (record.stateVersion !== 1 || !run || run.scriptVersion !== SCRIPT_VERSION
      || Object.values(run.branches).some(branch => branch.state.scriptVersion !== SCRIPT_VERSION)) {
      throw new GameError('SCRIPT_UNAVAILABLE', '这个存档的剧本版本暂不可用，请保留存档并联系维护者。', false, 503);
    }
    return record;
  }

  async create(owner: VisitorRecord, episodeId: EpisodeId, createKey: string) {
    if (owner.expiresAt <= this.now()) throw absent();
    const existing = await this.repository.findCreatedRun(owner.tokenHash, createKey);
    if (existing) {
      const record = await this.owned(owner, existing.id);
      return { view: present(createRun(record.document, episodeId, createKey), Boolean(this.agent)), created: false };
    }
    const document = emptyStore();
    const view = createRun(document, episodeId, createKey);
    const record: RunRecord = { id: view.runId, ownerHash: owner.tokenHash, createKey, episodeId,
      expiresAt: owner.expiresAt, version: 0, stateVersion: 1, document };
    if (await this.repository.insertRun(record)) return { view: present(view, Boolean(this.agent)), created: true };
    const winner = await this.repository.findCreatedRun(owner.tokenHash, createKey);
    if (!winner) throw conflict();
    const saved = await this.owned(owner, winner.id);
    return { view: present(createRun(saved.document, episodeId, createKey), Boolean(this.agent)), created: false };
  }

  async read(owner: VisitorRecord, runId: string, branchId: string) {
    const record = await this.owned(owner, runId);
    return present(readBranch(record.document, runId, branchId), Boolean(this.agent));
  }

  private async change(owner: VisitorRecord, runId: string, action: (document: GameStore) => PlayerView) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const record = await this.owned(owner, runId);
      const before = JSON.stringify(record.document);
      const view = action(record.document);
      if (before === JSON.stringify(record.document)) return { view: present(view, Boolean(this.agent)), changed: false };
      // An ending closes the branch and can never grow again; refusing it would strand the run at the limit.
      if (view.status !== 'ended') enforceCapacity(record.document);
      if (await this.repository.compareAndSetRun({ ...record, version: record.version + 1 }, record.version)) {
        return { view: present(view, Boolean(this.agent)), changed: true };
      }
    }
    throw conflict();
  }

  // One model call per new free-play turn, before any write. A replay, a failure or an unusable answer never blocks the turn.
  private async liveReply(owner: VisitorRecord, runId: string, branchId: string, input: TurnInput): Promise<LiveReply | undefined> {
    if (!this.agent || input.actionId !== 'free_dialogue') return undefined;
    const record = await this.owned(owner, runId);
    const branch = record.document.runs[runId].branches[branchId];
    if (Object.hasOwn(branch.requests, JSON.stringify(input.requestId))) return undefined;
    const brief = agentBrief(record.document, runId, branchId, input);
    const role = brief && roleFor(record.document.runs[runId].episodeId, brief.actorId);
    if (!brief || !role) return undefined;
    const fallback: LiveReply = { actorId: brief.actorId, line: role.fallback, because: [], source: 'authored' };
    const day = new Date(this.now()).toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.dayCount = 0; }
    if (this.inFlight.has(owner.tokenHash) || ++this.dayCount > (this.agent.dailyLimit ?? 2000)) return fallback;
    this.inFlight.add(owner.tokenHash);
    try {
      const prompt: AgentPrompt = { ...brief, goal: role.goal, moves: role.moves, playerText: input.params.text,
        playerKind: input.params.kind === 'action' ? 'action' : 'speech' };
      const answer = await this.agent.answer(prompt, AbortSignal.timeout(this.agent.timeoutMs));
      const line = answer.line.replace(/\s+/g, ' ').trim();
      const length = Array.from(line).length;
      if (length < 1 || length > 60) return fallback;
      const seen = new Set(branch.state.visibleEvents.filter(event => event.audience.includes(brief.actorId)).map(event => event.eventId));
      return { actorId: brief.actorId, line, because: answer.because.filter(id => seen.has(id)), source: 'live' };
    } catch {
      return fallback;
    } finally {
      this.inFlight.delete(owner.tokenHash);
    }
  }

  async turn(owner: VisitorRecord, runId: string, branchId: string, input: TurnInput) {
    const live = await this.liveReply(owner, runId, branchId, input);
    return (await this.change(owner, runId, document => {
      const view = readBranch(document, runId, branchId);
      // A requestId that already has a receipt is a replay: the engine answers it from the receipt or rejects a changed body with 409.
      // Parameter preconditions only apply to a first submission, otherwise a changed replay would be misreported as 422.
      const committed = Object.hasOwn(document.runs[runId].branches[branchId].requests, JSON.stringify(input.requestId));
      if (!committed) {
        if (input.actionId === 'free_dialogue' && !this.agent) {
          throw new GameError('AGENT_UNAVAILABLE', '实时 NPC 尚未接入，此版本仅支持已提供的剧情动作。', false, 422);
        }
        if (view.episodeId === 'reply' && /^(quote|reply)_/.test(input.actionId) && !input.params.parentMessageId) {
          throw new GameError('ACTION_UNAVAILABLE', '请明确选择当前可见的引用消息。', false, 422);
        }
        if (view.episodeId === 'romance' && input.actionId === 'ask_friend' && !input.params.forwardEventId) {
          throw new GameError('ACTION_UNAVAILABLE', '请先预览并确认要转发的消息。', false, 422);
        }
      }
      return submitTurn(document, runId, branchId, input, live);
    })).view;
  }

  async receipt(owner: VisitorRecord, runId: string, branchId: string, requestId: string) {
    const record = await this.owned(owner, runId);
    readBranch(record.document, runId, branchId);
    const receipt = record.document.runs[runId].branches[branchId].requests[JSON.stringify(requestId)];
    if (!receipt) throw absent();
    return present(structuredClone(receipt.result), Boolean(this.agent));
  }

  async fork(owner: VisitorRecord, runId: string, branchId: string, checkpointId: string, forkKey: string) {
    return this.change(owner, runId, document => forkBranch(document, runId, branchId, checkpointId, forkKey));
  }
}
