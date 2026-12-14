import type { AgentAnswer, AgentPrompt, ConfiguredAgent } from './types';

// A deterministic character: no network, no key, no model. It reads what the player said, picks a topic,
// and answers from a fixed table in that actor's voice. It can never grant a fact, a permission or a plot beat.
type Intent = 'night' | 'system' | 'roster' | 'meeting' | 'consent' | 'money' | 'phone' | 'quit' | 'blame' | 'greet' | 'other';

const TOPICS: { intent: Intent; topic: string; keys: string[] }[] = [
  { intent: 'night', topic: '夜班', keys: ['夜班', '值班', '夜里', '夜间', '晚上', '接听', '转接', '谁接', '加班'] },
  { intent: 'system', topic: '系统', keys: ['系统', '自动', '机器人', 'AI', '智能', '上线', '项目'] },
  { intent: 'roster', topic: '排班', keys: ['排班', '名单', '人员', '人手'] },
  { intent: 'meeting', topic: '纪要', keys: ['会议', '纪要', '会上', '记录', '汇报'] },
  { intent: 'consent', topic: '同意', keys: ['同意', '出面', '公开', '复现', '演示', '授权', '签字', '点头', '批准'] },
  { intent: 'money', topic: '补贴', keys: ['工资', '加班费', '补贴', '钱', '报销', '绩效'] },
  { intent: 'phone', topic: '电话', keys: ['电话', '手机', '微波炉', '来电', '叮'] },
  { intent: 'quit', topic: '离职', keys: ['辞职', '不干', '走人', '离职'] },
  { intent: 'blame', topic: '责任', keys: ['责任', '谁的错', '出问题', '投诉', '客户', '背锅'] },
  { intent: 'greet', topic: '', keys: ['你好', '您好', '早', '在吗', '嗨', 'hello'] },
];

const LINES: Record<string, Record<Intent, string[]>> = {
  boss: {
    night: ['{t}的事，报表上都有。先把上线日期守住。', '夜里我只看汇总，细节你问系统。', '别把{t}翻出来讲，今天只谈上线。'],
    system: ['系统昨晚又辛苦了，报表挺好看。', '系统比人稳，这是我的结论。', '{t}的指标我盯着，你放心。'],
    roster: ['排班表你签了就行，人事会归档。', '名单我不管，人事管。', '{t}这种小事别拿到会上说。'],
    meeting: ['会上把结论说清楚就行，纪要别写太细。', '纪要写一页，剩下交给系统。', '{t}里别写夜里的细节。'],
    consent: ['谁点头谁出面，我不替人表态。', '这事得本人开口，你别替他们答应。'],
    money: ['预算就这些，{t}等上线以后再谈。', '先把项目做完，别的往后放。'],
    phone: ['电话？系统会接，你不用守。', '那声“叮”是系统在值班，别多想。'],
    quit: ['年轻人别急，先把这一仗打完。', '走之前把交接写清楚就行。'],
    blame: ['责任按流程走，先看报表。', '出了问题先归因，别先找人。'],
    greet: ['来了？坐。主位给你留着。', '正好，纪要等你开头。'],
    other: ['你刚说「{q}」？先看报表。', '「{q}」这句我听见了，上线日期别动。', '这事回头再说，先看报表。'],
  },
  hr: {
    night: ['我需要今晚的接听人名字，{t}这栏空着我没法归档。', '接听人写谁，我就通知谁。', '{t}的事我只管记录，不管安排。'],
    system: ['系统那边我不懂，我只要流程合规。', '系统上线我不管，我管名单。'],
    roster: ['排班表给我一份，我按名单归档。', '名单定了，我就发通知。', '{t}上还缺一个接听人。'],
    meeting: ['纪要我记，你说我写。', '会上说的我都会记，包括{t}。'],
    consent: ['这事得当事人自己说，我记不了。', '我只能记录，谁开口谁负责。'],
    money: ['{t}要走流程，不是我一个人能定的。', '补贴要批，你写申请。'],
    phone: ['来电记录我会留一份。', '电话我不管，我管归档。'],
    quit: ['离职要提前申请，我按流程办。', '你要走，先把交接单签了。'],
    blame: ['责任我不判定，我只记录。', '谁负责我记谁，别的我不掺和。'],
    greet: ['你好，我是人事。名单给我就行。', '来了？正好缺一个接听人。'],
    other: ['「{q}」我记下了，会后再说。', '这句我记下了，还有别的吗？', '流程上我只能记录，不能替你决定。'],
  },
  old_lead: {
    night: ['你再拨一次，就知道谁在接了。', '{t}的实情我清楚，但别在会上替我讲。', '夜里那通电话，最后转到我这儿。'],
    system: ['系统解决不了的单，会往后转。', '别全信系统，它也有转不出去的时候。'],
    roster: ['名单上我那栏，早就不该有我。', '排班表你再看看夜班那一行。', '{t}写的是自动，值的是人。'],
    meeting: ['会上我不多说。你要问，私下问。', '纪要里别写我的名字，除非我开口。'],
    consent: ['要我出面，你得先私下问我。', '这事我点头才算数，别替我答应。'],
    money: ['{t}我早就不指望了。', '补偿我不要，我要个准话。'],
    phone: ['我口袋里的手机，夜里会亮。', '你听见的那声“叮”，是我还在。'],
    quit: ['我走不了，手上的单还没交完。', '等交接完再说走的事。'],
    blame: ['别查谁的问题，先看单子转给了谁。', '责任我认一半，另一半是排班。'],
    greet: ['来了。这位置不好坐吧。', '小声点，隔壁就是会议室。'],
    other: ['「{q}」这话我不方便先说。', '你说到「{q}」——答案就在记录里。', '我听着呢。你想清楚再问。'],
  },
};

const ACTION_LINES: Record<string, string[]> = {
  boss: ['别在会上做这个，坐下。', '你这动作挺有创意，报表上写不进去。', '先停一下，大家都在看。'],
  hr: ['这个我记不了，流程里没有。', '请坐好，纪要只记发言。'],
  old_lead: ['别闹了，隔壁听得见。', '你这动作我懂，但别在会上做。'],
};

const MOVES: Record<string, Partial<Record<Intent, string>>> = {
  boss: { night: 'ask_evidence', system: 'deflect', consent: 'deflect', money: 'deflect', quit: 'deflect', blame: 'deflect' },
  hr: { night: 'ask_detail', consent: 'note', money: 'note', quit: 'note', blame: 'note' },
  old_lead: { night: 'hint', system: 'hint', consent: 'decline', meeting: 'decline' },
};

function detect(text: string): { intent: Intent; topic: string } {
  const lower = text.toLowerCase();
  let best: { intent: Intent; topic: string; at: number } | undefined;
  for (const entry of TOPICS) {
    for (const key of entry.keys) {
      const at = lower.indexOf(key.toLowerCase());
      if (at >= 0 && (!best || at < best.at)) best = { intent: entry.intent, topic: entry.topic, at };
    }
  }
  return best ? { intent: best.intent, topic: best.topic } : { intent: 'other', topic: '' };
}

function answer(prompt: AgentPrompt): AgentAnswer {
  const text = prompt.playerText.replace(/\s+/g, ' ').trim();
  const { intent, topic } = detect(text);
  const quote = Array.from(text).slice(0, 12).join('');
  const seed = Array.from(text).reduce((sum, character) => sum + (character.codePointAt(0) ?? 0), 0) + prompt.knownEvents.length;
  const table = LINES[prompt.actorId];
  const candidates = prompt.playerKind === 'action' ? ACTION_LINES[prompt.actorId]
    : table ? table[intent].map(line => line.replace('{t}', topic).replace('{q}', quote)) : undefined;
  const line = candidates?.length ? candidates[seed % candidates.length]
    : '这话我听见了，但这里没法回答。';
  const move = prompt.playerKind === 'action' ? (MOVES[prompt.actorId]?.consent ?? 'answer') : (MOVES[prompt.actorId]?.[intent] ?? 'answer');
  const latest = prompt.knownEvents.at(-1)?.eventId;
  return { move, line: Array.from(line).slice(0, 60).join(''), because: latest ? [latest] : [] };
}

export function createRuleAgent(): ConfiguredAgent {
  return { kind: 'rules', timeoutMs: 6000, async answer(prompt) { return answer(prompt); } };
}
