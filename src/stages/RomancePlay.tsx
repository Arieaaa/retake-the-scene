import { useEffect, useId, useRef, useState } from 'react';
import type { PlayerView, VisibleEvent } from '../../shared/contracts';
import './prop-play.css';

type Props = {
  view: PlayerView;
  disabled: boolean;
  onAction: (actionId: string, params: Record<string, string>) => void;
};
type Clip = { messageId: string; start: number; end: number; hideSender: boolean };

function senderOf(message: VisibleEvent) {
  return message.actorName || (message.channel === 'coach' ? '退堂鼓' : message.channel === 'soda' ? '汽水' : message.actorId);
}

export default function RomancePlay(props: Props) {
  if (!props.view.romancePlay) return null;
  // A fresh server revision or branch discards drafts; a busy prop alone does not.
  return <RomanceSurface key={`${props.view.runId}:${props.view.branchId}:${props.view.revision}`} {...props} />;
}

function RomanceSurface({ view, disabled, onAction }: Props) {
  const id = useId();
  const allowedIds = new Set(view.romancePlay!.messageIds);
  const messages = view.visibleEvents.filter(event => allowedIds.has(event.eventId) && Array.from(event.text).length > 0);
  const [clip, setClip] = useState<Clip>(() => ({
    messageId: messages[0]?.eventId ?? '',
    start: 0,
    end: Array.from(messages[0]?.text ?? '').length,
    hideSender: false,
  }));
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const message = messages.find(event => event.eventId === clip.messageId);
  const points = Array.from(message?.text ?? '');
  const valid = !!message && Number.isInteger(clip.start) && Number.isInteger(clip.end)
    && clip.start >= 0 && clip.start < clip.end && clip.end <= points.length;
  const excerpt = valid ? points.slice(clip.start, clip.end).join('') : '';
  const sender = message ? senderOf(message) : '';
  const signature = JSON.stringify([clip, message?.text, sender]);
  const ended = view.status === 'ended';
  const locked = disabled || view.status !== 'ready';
  const confirming = valid && confirmation === signature && !ended;
  // Only delivered screenshots and replies from the friend belong in this receipt.
  // Never reconstruct a delivery from its source/cause IDs or the current draft.
  const receipts = view.visibleEvents.filter(event => event.kind === 'screenshot_forwarded'
    || (event.channel === 'friend' && event.actorId === 'friend'));

  useEffect(() => {
    if (confirming) confirmHeading.current?.focus();
  }, [confirming]);

  function changeClip(next: Clip) {
    if (locked) return;
    setConfirmation(null);
    setClip(next);
  }

  function changeRange(edge: 'start' | 'end', value: number) {
    if (!Number.isFinite(value) || !points.length) return;
    if (edge === 'start') {
      const start = Math.max(0, Math.min(points.length - 1, Math.round(value)));
      changeClip({ ...clip, start, end: Math.max(start + 1, clip.end) });
    } else {
      const end = Math.max(1, Math.min(points.length, Math.round(value)));
      changeClip({ ...clip, start: Math.min(clip.start, end - 1), end });
    }
  }

  function cancelConfirmation() {
    setConfirmation(null);
    previewButton.current?.focus();
  }

  function send() {
    if (locked || !valid || !confirming) return;
    setConfirmation(null);
    onAction('romance_forward', {
      messageId: clip.messageId,
      start: String(clip.start),
      end: String(clip.end),
      hideSender: String(clip.hideSender),
    });
  }

  return <section className="romance-play" aria-labelledby={`${id}-title`} data-ended={ended} onKeyDown={event => {
    if (event.key === 'Escape' && confirming) {
      event.preventDefault();
      event.stopPropagation();
      cancelConfirmation();
    }
  }}>
    <header className="romance-play-heading">
      <div className="romance-play-eyebrow"><span>两窗之间 / 裁片台</span><span role="status">{ended ? '已谢幕 · 只读回执' : disabled || view.status === 'pending' ? '等待服务器 · 草稿保留' : '本地裁片 · 不推进幕'}</span></div>
      <h2 id={`${id}-title`}>{ended ? '留下的投递回执' : '只把这一小段，交给阿圆'}</h2>
    </header>

    {!ended && <div className="romance-play-editor">
      {messages.length === 0 ? <p className="romance-play-note" role="status">还没有服务器允许裁片的可见消息。不会从隐藏聊天或本地存储取材。</p> : <>
        <fieldset className="romance-play-fields" disabled={locked} aria-describedby={`${id}-instructions`}>
          <legend>1 / 选一条可见消息</legend>
          <label className="romance-play-field" htmlFor={`${id}-message`}>裁片来源
            <select id={`${id}-message`} value={message ? clip.messageId : ''} onChange={event => {
              const next = messages.find(item => item.eventId === event.target.value);
              if (next) changeClip({ ...clip, messageId: next.eventId, start: 0, end: Array.from(next.text).length });
            }}>
              {!message && <option value="" disabled>请重新选择可见消息</option>}
              {messages.map((item, index) => <option key={item.eventId} value={item.eventId}>{index + 1} · {senderOf(item)} · {Array.from(item.text).slice(0, 32).join('')}{Array.from(item.text).length > 32 ? '…' : ''}</option>)}
            </select>
          </label>
          <p className="romance-play-note" id={`${id}-instructions`}>按 Unicode 码点裁剪，起点包含、终点不包含。方向键微调，Home / End 到两端；反复裁片不会发送或推进幕。</p>
          {message && <>
            <div className="romance-play-source" tabIndex={0} role="region" aria-label="原文，仅自己可见，不是投递内容">
              <span>原文 · 仅自己可见 · {points.length} 个码点</span>
              <p>{valid ? <>{points.slice(0, clip.start).join('')}<mark>{excerpt}</mark>{points.slice(clip.end).join('')}</> : message.text}</p>
            </div>
            <div className="romance-play-ranges">
              <label htmlFor={`${id}-start`}>起点（含）<output htmlFor={`${id}-start`}>{clip.start}</output>
                <input id={`${id}-start`} name="start" type="range" min={0} max={points.length - 1} step={1} value={clip.start} aria-label="裁片起点，包含此码点" aria-valuetext={`第 ${clip.start} 个码点，包含`} onChange={event => changeRange('start', event.currentTarget.valueAsNumber)} />
              </label>
              <label htmlFor={`${id}-end`}>终点（不含）<output htmlFor={`${id}-end`}>{clip.end}</output>
                <input id={`${id}-end`} name="end" type="range" min={1} max={points.length} step={1} value={clip.end} aria-label="裁片终点，不包含此码点" aria-valuetext={`第 ${clip.end} 个码点，不包含`} onChange={event => changeRange('end', event.currentTarget.valueAsNumber)} />
              </label>
            </div>
            <label className="romance-play-checkbox" htmlFor={`${id}-hide`}>
              <input id={`${id}-hide`} name="hideSender" type="checkbox" checked={clip.hideSender} onChange={event => changeClip({ ...clip, hideSender: event.target.checked })} />
              <span>遮住窗口名<small>只遮标签，不改动截取文本里的名字。</small></span>
            </label>
          </>}
        </fieldset>

        <section className="romance-play-preview" aria-labelledby={`${id}-preview-title`}>
          <div className="romance-play-preview-heading"><h3 id={`${id}-preview-title`}>2 / 裁后卡片</h3><span>未发送草稿</span></div>
          <p className="romance-play-note">固定收件人：阿圆。只投递下方窗口名标签和截取文本，不附带其他聊天。</p>
          {valid ? <article className="romance-play-card" aria-label="待发送裁片预览">
            <header>{clip.hideSender ? '窗口名已遮住' : sender}</header>
            <p>{excerpt}</p>
          </article> : <p role="status">请选择有效消息和非空裁片范围后再预览。</p>}
          <button ref={previewButton} className="romance-play-primary" type="button" data-action={confirming ? undefined : 'romance_forward'} data-phase="preview" disabled={locked || !valid || confirming} aria-expanded={confirming} aria-controls={`${id}-confirmation`} onClick={() => {
            if (!locked && valid) setConfirmation(signature);
          }}>把这张裁片发给阿圆…</button>
          {confirming && <div className="romance-play-confirmation" id={`${id}-confirmation`} role="group" aria-labelledby={`${id}-confirm-title`} aria-describedby={`${id}-confirm-note`}>
            <h3 ref={confirmHeading} tabIndex={-1} id={`${id}-confirm-title`}>确认只发送上方这张裁片？</h3>
            <p id={`${id}-confirm-note`}>阿圆将收到 {clip.end - clip.start} 个码点的正文，{clip.hideSender ? '窗口名已遮住' : `窗口名为「${sender}」`}。未选中的原文不会发送。修改裁片会取消本次确认。</p>
            <div className="romance-play-actions">
              <button type="button" onClick={cancelConfirmation}>取消，继续裁剪</button>
              <button type="button" className="romance-play-primary" data-action="romance_forward" data-phase="confirm" disabled={locked || !valid} onClick={send}>确认发送给阿圆</button>
            </div>
          </div>}
        </section>
      </>}
    </div>}

    <section className="romance-play-receipts" aria-labelledby={`${id}-receipts-title`}>
      <h3 id={`${id}-receipts-title`}>阿圆实际收到</h3>
      <p className="romance-play-note">这里只显示服务器确认的裁片投递与阿圆回执，不把裁片原文当作已发送。</p>
      {receipts.length ? <div className="romance-play-receipt-scroll" role="region" tabIndex={0} aria-label="已确认投递与阿圆回执">
        <ol>{receipts.map(event => <li key={event.eventId} data-event-id={event.eventId} data-kind={event.kind}>
          <span>{event.kind === 'screenshot_forwarded' ? '已投递裁片 · 服务器确认' : '阿圆回执'}</span>
          <p>{event.text}</p>
        </li>)}</ol>
      </div> : <p className="romance-play-empty" role="status">尚无裁片投递回执。预览不等于发送。</p>}
    </section>
  </section>;
}
