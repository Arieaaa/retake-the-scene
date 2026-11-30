import { useCallback, useId, useRef, useState } from 'react';
import type { PlayerView } from '../../shared/contracts';
import './wedding-desk.css';

type Props = {
  view: PlayerView;
  disabled: boolean;
  onAction: (actionId: string, params: Record<string, string>) => void;
};
type Desk = NonNullable<PlayerView['weddingDesk']>;
type Clip = NonNullable<Desk['preview']>;
const clips: Clip[] = ['photos', 'original', 'credits'];
const clipNames: Record<Clip, string> = {
  photos: '婚礼照片',
  original: '旧原片',
  credits: '待确认新片尾',
};
const timecode = (seconds: number) => `00:${String(seconds).padStart(2, '0')}`;
const clipName = (clip: Clip, authorized: boolean) => clip === 'credits' && authorized ? '本人确认的新片尾' : clipNames[clip];

// This copy describes only the selected material, never an ending or a private clue.
function publicText(clip: Clip) {
  switch (clip) {
    case 'photos': return '婚礼照片。不会同时公开旧原片或新片尾。';
    case 'original': return '旧原片按原版本播放，片尾保持原样，不会自动补写署名。';
    case 'credits': return '本人确认的新片尾，显示林禾确认的署名。';
  }
}

function previewFrame(clip: Clip, seconds: number, view: PlayerView, authorized: boolean) {
  if (clip === 'photos') return {
    title: seconds < 19 ? '照片 · 前段' : '照片 · 后段',
    text: '婚礼照片的文字占位示意，不是真实照片或视频。',
  };
  if (clip === 'credits') return {
    title: authorized ? '新片尾 · 本人已授权' : '新片尾 · 待本人确认',
    text: authorized
      ? '林禾确认的署名。私看与公开播出仍是两个独立动作。'
      : '这里只显示待确认的片尾占位，不预写署名或她的回应。私看不等于授权。',
  };
  const known = seconds >= 30 ? view.inventory.find(clue => clue.id === 'missing_credit') : undefined;
  return {
    title: seconds < 12 ? '旧原片 · 开头' : seconds < 30 ? '旧原片 · 中段' : '旧原片 · 片尾',
    text: known ? `${known.title}：${known.text}` : '旧原片的文字占位示意。拖动不会发现或保存新线索；请提交私看，以服务端返回为准。',
  };
}

export default function WeddingDesk(props: Props) {
  if (!props.view.weddingDesk) return null;
  // A new server revision/branch is a hard boundary for drafts and public confirmation.
  // Ordinary rerenders (including the shared disabled lock) never overwrite edits.
  return <WeddingSurface key={`${props.view.runId}:${props.view.branchId}:${props.view.revision}`} {...props} desk={props.view.weddingDesk} />;
}

function WeddingSurface({ view, desk, disabled, onAction }: Props & { desk: Desk }) {
  const id = useId();
  const broadcastButton = useRef<HTMLButtonElement>(null);
  const focusConfirmation = useCallback((node: HTMLDivElement | null) => { node?.focus(); }, []);
  const [selected, setSelected] = useState<Clip>(desk.preview ?? 'photos');
  const [withWriter, setWithWriter] = useState(desk.previewWithWriter);
  const [seconds, setSeconds] = useState(0);
  const [confirmation, setConfirmation] = useState<Clip | null>(null);
  const ended = view.status === 'ended';
  const locked = disabled || view.status !== 'ready';
  const matchesSavedPreview = selected === desk.preview && withWriter === desk.previewWithWriter;
  const canAuthorize = desk.preview === 'credits' && desk.previewWithWriter && !desk.authorized;
  const canBroadcast = matchesSavedPreview && desk.preview !== null && (desk.preview !== 'credits' || desk.authorized);
  const canFinish = desk.program === 'original' || desk.program === 'credits';
  const activeConfirmation = !locked && canBroadcast && confirmation === desk.preview ? confirmation : null;
  const displayClip = ended ? desk.preview : selected;
  const frame = displayClip ? previewFrame(displayClip, ended ? 38 : seconds, view, desk.authorized) : null;
  const programName = desk.program === 'holding' ? '已停播 · 待机画面' : desk.program === 'intro' ? '片头' : clipName(desk.program, desk.authorized);
  const programText = desk.program === 'holding' ? '全场大屏已停止播放片段，停留在待机画面。'
    : desk.program === 'intro' ? '全场大屏播放片头，尚未切入旧原片或新片尾。'
      : publicText(desk.program);
  const savedPreview = desk.preview ? `${clipName(desk.preview, desk.authorized)} · ${desk.previewWithWriter ? '你和林禾' : '仅自己'}` : '尚无私看存档';
  const broadcastReason = !matchesSavedPreview ? '当前选片或私看对象尚未存档，先提交私看。'
    : desk.preview === 'credits' && !desk.authorized ? '新片尾尚无本人授权，不能公开播出。'
      : '下一步会展示全场将看到的内容；二次确认后才会播出。';

  function submit(actionId: string, params: Record<string, string> = {}) {
    if (locked) return;
    setConfirmation(null);
    onAction(actionId, params);
  }

  function cancelBroadcast() {
    setConfirmation(null);
    broadcastButton.current?.focus();
  }

  function broadcast() {
    if (!activeConfirmation || !canBroadcast || activeConfirmation !== desk.preview) return;
    submit('wedding_broadcast', { clip: activeConfirmation });
  }

  return <section className="wedding-desk" aria-labelledby={`${id}-title`} data-ended={ended}>
    <header className="wedding-heading">
      <div className="wedding-eyebrow"><span>婚礼现场 / 独立控台</span><span role="status">{ended ? '已谢幕 · 只读留存' : locked ? '等待服务器确认' : '私看与公播分离'}</span></div>
      <h2 id={`${id}-title`}>先在小窗看，再决定给谁看</h2>
      {!ended && <p>选片和拖动只改变本地小窗；大屏只随已确认的公开动作改变。</p>}
    </header>

    <div className="wedding-monitors">
      <section className="wedding-monitor wedding-preview" aria-labelledby={`${id}-preview-title`}>
        <header className="wedding-monitor-heading">
          <h3 id={`${id}-preview-title`}><span>PREVIEW</span>控台私看</h3>
          <span className="wedding-channel">{desk.preview && desk.previewWithWriter ? '已存档：你和林禾' : '仅自己'}</span>
        </header>
        <div className="wedding-frame" data-clip={displayClip ?? 'none'}>
          <div className="wedding-frame-meta"><span>原创示意帧 · 非真实视频</span>{!ended && <span>{timecode(seconds)} / 00:38</span>}</div>
          <div className="wedding-frame-copy"><span className="wedding-frame-overline">{ended ? '私看记录留存' : '本地小窗 · 未保存'}</span><h4>{frame?.title ?? '尚无私看片段'}</h4><p>{frame?.text ?? '本次存档没有私看记录。'}</p></div>
          <span className="wedding-frame-bottom">不会送往全场大屏</span>
        </div>
        <p className="wedding-saved" aria-live="polite" aria-atomic="true"><span>服务端已存档私看</span><b>{savedPreview}</b></p>
        {!ended && <div className="wedding-timeline">
          <label htmlFor={`${id}-time`}>本地预览时间轴 <span>未保存</span></label>
          <input id={`${id}-time`} type="range" min="0" max="38" step="1" value={seconds} disabled={locked} aria-valuetext={`${seconds} 秒，共 38 秒；本地示意，未保存`} aria-describedby={`${id}-time-help`} onChange={event => { setSeconds(Number(event.target.value)); setConfirmation(null); }} />
          <div className="wedding-time-marks" aria-hidden="true"><span>00:00</span><span>00:19</span><span>00:38</span></div>
          <p id={`${id}-time-help`}>方向键微调，Home / End 到首尾。时间位置不存档，也不会控制大屏进度。</p>
        </div>}
      </section>

      <section className="wedding-monitor wedding-program" aria-labelledby={`${id}-program-title`}>
        <header className="wedding-monitor-heading">
          <h3 id={`${id}-program-title`}><span>PROGRAM</span>全场大屏</h3>
          <span className="wedding-channel">{ended ? '谢幕时的状态' : '全场可见'}</span>
        </header>
        <div className="wedding-frame" data-program={desk.program} aria-live="polite" aria-atomic="true">
          <div className="wedding-frame-meta"><span>服务端状态 · 非视频流</span><span>{desk.program === 'holding' ? '待机' : ended ? '已留存' : '播出中'}</span></div>
          <div className="wedding-frame-copy"><span className="wedding-frame-overline">{ended ? '最后公开画面' : '当前公开画面'}</span><h4>{programName}</h4><p>{programText}</p></div>
          <span className="wedding-frame-bottom">本地选片、拖动均不会切换此窗</span>
        </div>
        <p className="wedding-saved" aria-live="polite" aria-atomic="true"><span>新片尾的后续播放许可</span><b>{desk.authorized ? '本人已授权 · 换片不会使许可失效' : '未获授权或已撤销 · 不可播新片尾'}</b></p>
        {!ended && <div className="wedding-program-note"><p>这里不显示私看线索，也不模拟播放进度。停播与撤销许可都不能收回已公开的内容。</p></div>}
      </section>
    </div>

    {ended ? <section className="wedding-result" aria-labelledby={`${id}-result-title`}>
      <h3 id={`${id}-result-title`}>{view.ending?.title ?? '本次控台操作已结束'}</h3>
      {view.ending ? <><p>{view.ending.text}</p><blockquote>{view.ending.line}</blockquote></> : <p>两个窗口保留服务端最终状态，不能再修改。</p>}
    </section> : <div className="wedding-controls">
      <fieldset className="wedding-sources" disabled={locked} aria-describedby={`${id}-draft-help`}>
        <legend>01 / 选片 <span>本地草稿</span></legend>
        <div className="wedding-source-grid">
          {clips.map(clip => <label className="wedding-source" key={clip} data-selected={selected === clip}>
            <input type="radio" name={`${id}-clip`} value={clip} checked={selected === clip} onChange={() => { setSelected(clip); setSeconds(0); setConfirmation(null); }} />
            <span className="wedding-source-copy"><b>{clipName(clip, desk.authorized)}</b><span>{desk.preview === clip ? `已存档私看 · ${desk.previewWithWriter ? '和林禾' : '仅自己'}` : '非当前私看存档'}</span><span data-on-air={desk.program === clip}>{desk.program === clip ? '全场正在播出' : '当前未公开播出'}</span>{clip === 'credits' && <span>{desk.authorized ? '本人已授权' : '需本人授权'}</span>}</span>
          </label>)}
        </div>
        <p id={`${id}-draft-help`}>{matchesSavedPreview ? '选片与已存档私看一致。时间轴始终只是本地示意。' : '选片或私看对象已改动，尚未保存；大屏没有变化。'}</p>
      </fieldset>

      <section className="wedding-private-actions" aria-labelledby={`${id}-private-title`}>
        <h3 id={`${id}-private-title`}>02 / 私看并存档</h3>
        <label className="wedding-writer"><input type="checkbox" checked={withWriter} disabled={locked} onChange={event => { setWithWriter(event.target.checked); setConfirmation(null); }} /><span>邀请林禾一起私看 <small>仅设置下一次私看对象，不会立即邀请或授权</small></span></label>
        <p>将私看「{clipName(selected, desk.authorized)}」· {withWriter ? '仅你和林禾' : '仅自己'}。提交后才保存私看记录；不保存时间轴位置。</p>
        <button type="button" className="wedding-button wedding-primary" data-action="wedding_preview" disabled={locked} onClick={() => submit('wedding_preview', { clip: selected, withWriter: String(withWriter) })}>私看并存档</button>
      </section>

      <section className="wedding-permission" aria-labelledby={`${id}-permission-title`}>
        <h3 id={`${id}-permission-title`}>03 / 新片尾许可</h3>
        <p id={`${id}-authorize-help`}>{desk.authorized ? '本人已授权。换片和私看不改变已有许可；授权也不会自动公播。' : '须先将新片尾与林禾一起私看并存档，再请求本人确认播放。仅自己私看不能取得授权。'}</p>
        <div className="wedding-button-row">
          <button type="button" className="wedding-button" data-action="wedding_authorize" disabled={locked || !canAuthorize} aria-describedby={`${id}-authorize-help`} onClick={() => { if (canAuthorize) submit('wedding_authorize'); }}>请林禾确认播放许可</button>
          <button type="button" className="wedding-button" data-action="wedding_revoke" disabled={locked || !desk.authorized} aria-describedby={`${id}-revoke-help`} onClick={() => { if (desk.authorized) submit('wedding_revoke'); }}>撤销后续许可</button>
        </div>
        <p className="wedding-note" id={`${id}-revoke-help`}>撤销后续许可：若正在播新片尾，会停播；历史公开内容不会撤回。</p>
      </section>

      <section className="wedding-output" aria-labelledby={`${id}-output-title`}>
        <h3 id={`${id}-output-title`}>04 / 切换全场大屏</h3>
        <p id={`${id}-broadcast-help`}>{broadcastReason}</p>
        <div className="wedding-button-row">
          <button ref={broadcastButton} type="button" className="wedding-button wedding-broadcast" data-action={activeConfirmation ? undefined : 'wedding_broadcast'} disabled={locked || !canBroadcast} aria-describedby={`${id}-broadcast-help`} aria-expanded={Boolean(activeConfirmation)} aria-controls={activeConfirmation ? `${id}-confirmation` : undefined} onClick={() => { if (canBroadcast) setConfirmation(desk.preview); }}>准备公开播出</button>
          <button type="button" className="wedding-button" data-action="wedding_stop" disabled={locked || desk.program === 'holding'} onClick={() => { if (desk.program !== 'holding') submit('wedding_stop'); }}>停止全场播放</button>
        </div>
        {activeConfirmation && <div id={`${id}-confirmation`} className="wedding-confirmation" role="group" aria-label="确认公开播出" aria-describedby={`${id}-public-copy`} tabIndex={-1} ref={focusConfirmation} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelBroadcast(); } }}>
          <h4>确认公开播出</h4>
          <p>将替换全场大屏为「{clipName(activeConfirmation, desk.authorized)}」。</p>
          <p className="wedding-public-copy" id={`${id}-public-copy`}><b>全场将看到：</b>{publicText(activeConfirmation)}</p>
          <p>不会公开控台私看记录；已经播出的内容无法收回。此次播出不会自动谢幕。</p>
          <div className="wedding-button-row">
            <button type="button" className="wedding-button" onClick={cancelBroadcast}>取消，不改变大屏</button>
            <button type="button" className="wedding-button wedding-broadcast" data-action="wedding_broadcast" disabled={locked || !canBroadcast} onClick={broadcast}>确认向全场播出</button>
          </div>
        </div>}
      </section>

      <footer className="wedding-finish">
        <p id={`${id}-finish-help`}>{canFinish ? '当前全场节目可以谢幕。也可以继续操作，不会自动推进三幕。谢幕保留服务端状态，不保存本地草稿。' : '只有全场节目为旧原片或本人授权的新片尾时才能谢幕；照片、片头与待机不会自动结束。'}</p>
        <button type="button" className="wedding-button" data-action="wedding_finish" disabled={locked || !canFinish} aria-describedby={`${id}-finish-help`} onClick={() => { if (canFinish) submit('wedding_finish'); }}>以当前全场节目谢幕</button>
      </footer>
    </div>}
  </section>;
}
