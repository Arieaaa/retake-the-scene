// Server-side NPC dialogue. An agent only ever produces a line for one addressed actor; it never touches game state.
export interface AgentPrompt {
  actorId: string;
  actorName: string;
  channel: string;
  goal: string;
  moves: string[];
  knownEvents: { eventId: string; text: string }[];
  playerText: string;
  playerKind: 'speech' | 'action';
}
export interface AgentAnswer { move: string; line: string; because: string[] }
export interface AgentClient { answer(prompt: AgentPrompt, signal?: AbortSignal): Promise<AgentAnswer> }
export interface ConfiguredAgent extends AgentClient { timeoutMs: number; dailyLimit?: number }
export type AgentFetch = (url: string, init: RequestInit) => Promise<Response>;
