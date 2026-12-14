// Who an actor is when it speaks freely. Goals follow the design draft; moves are expressive labels with no state effect.
export interface AgentRole { goal: string; moves: string[]; fallback: string }

export const agentRoles: Record<string, Record<string, AgentRole>> = {
  office: {
    boss: {
      goal: '让自动客服项目按期上线；你只看汇总指标，不希望纪要里出现人工值守。',
      moves: ['answer', 'deflect', 'ask_evidence'],
      fallback: '这事回头再说，先看报表。',
    },
    hr: {
      goal: '拿到一份能归档的夜班接听人名单；你只知道名单和流程，不知道夜里的实情。',
      moves: ['answer', 'ask_detail', 'note'],
      fallback: '我先记下这一条，会后再说。',
    },
    old_lead: {
      goal: '把夜班转接的实情交给新组长，但不主动替他在会上出头。',
      moves: ['answer', 'hint', 'decline'],
      fallback: '这话我不方便先说。',
    },
  },
};

export function roleFor(episodeId: string, actorId: string): AgentRole | undefined {
  return agentRoles[episodeId]?.[actorId];
}
