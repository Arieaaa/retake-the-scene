import { useId, useState } from 'react';
import type { PlayerView } from '../../shared/contracts';
import './prop-play.css';

type Props = {
  view: PlayerView;
  disabled: boolean;
  onAction: (actionId: string, params: Record<string, string>) => void;
};
type HissState = NonNullable<PlayerView['hissPlay']>;
type Pose = Pick<HissState, 'distance' | 'volume' | 'toyX'>;
type Binding = NonNullable<HissState['binding']>;

const moods: Record<HissState['mood'], string> = { calm: '平静', watching: '留意玩具', hissing: '正在哈气' };
const bindings: Record<Binding, string> = { back: '返回上一页', cover: '定格封面', duet: '左右合拍' };
const controls = [
  { key: 'distance', label: '距猫距离', low: '0 · 贴近', high: '100 · 退远' },
  { key: 'volume', label: '剧内虚拟音量', low: '0 · 安静', high: '100 · 响亮' },
  { key: 'toyX', label: '逗猫棒横向位置', low: '0 · 左侧', high: '100 · 右侧' },
] as const;
const poseOf = ({ distance, volume, toyX }: Pose): Pose => ({ distance, volume, toyX });
const playerX = (distance: number) => 70 + (100 - distance) * 2.7;
const toyX = (position: number) => 60 + position * 5.2;

function Player({ x, ghost = false }: { x: number; ghost?: boolean }) {
  return <g className={ghost ? 'hiss-play-player hiss-play-ghost' : 'hiss-play-player'} transform={`translate(${x} 0)`}>
    <ellipse className="hiss-play-shadow" cx="0" cy="310" rx="37" ry="7" />
    <path className="hiss-play-player-body" d="M -19 263 Q -24 239 0 238 Q 24 239 19 263 L 15 282 H -15 Z" />
    <path className="hiss-play-limbs" d="M -12 280 L -17 306 M 12 280 L 19 306 M -18 249 L -29 276 M 18 249 L 30 266 L 39 256" />
    <circle className="hiss-play-player-head" cx="0" cy="218" r="19" />
    <path className="hiss-play-player-hair" d="M -19 219 Q -27 191 3 197 Q 23 197 20 217 L 11 210 L -6 211 L -11 219 Z" />
    <circle className="hiss-play-ink" cx="9" cy="220" r="2" />
  </g>;
}

function Cat({ mood }: { mood: HissState['mood'] }) {
  const hissing = mood === 'hissing';
  const watching = mood === 'watching';
  return <g className="hiss-play-cat" transform="translate(454 190)">
    <path className="hiss-play-cat-tail" d="M 25 30 Q 79 41 69 8 Q 64 -2 58 7" />
    <ellipse className="hiss-play-cat-fur" cx="2" cy="23" rx="40" ry="28" />
    <path className="hiss-play-cat-fur" d={hissing ? 'M -35 -11 L -49 -33 L -14 -27 L 17 -28 L 46 -33 L 33 -9 Z' : 'M -33 -13 L -29 -45 L -8 -28 L 17 -29 L 34 -43 L 34 -9 Z'} />
    <ellipse className="hiss-play-cat-fur" cy="-10" rx="41" ry="32" />
    <path className="hiss-play-cat-stripes" d="M -10 -39 L -8 -28 M 3 -41 L 3 -27 M 15 -37 L 12 -27 M -37 -3 L -27 0 M 36 -3 L 26 0" />
    <ellipse className="hiss-play-cat-eye" cx="-16" cy="-12" rx="8" ry={hissing ? 5 : 7} />
    <ellipse className="hiss-play-cat-eye" cx="15" cy="-12" rx="8" ry={hissing ? 5 : 7} />
    <ellipse className="hiss-play-ink" cx={watching ? -12 : -18} cy="-12" rx="2.5" ry="5" />
    <ellipse className="hiss-play-ink" cx={watching ? 19 : 13} cy="-12" rx="2.5" ry="5" />
    <path className="hiss-play-cat-nose" d="M -4 -1 L 4 -1 L 0 4 Z" />
    {hissing ? <><ellipse className="hiss-play-cat-mouth" cy="13" rx="9" ry="10" /><path className="hiss-play-cat-tooth" d="M -6 6 L -3 12 L 0 6 M 2 6 L 5 12 L 7 6" /></> : <path className="hiss-play-cat-stripes" d="M 0 4 V 8 M -7 8 Q 0 15 7 8" />}
    <path className="hiss-play-whiskers" d="M -22 6 L -53 1 M -22 11 L -52 15 M 22 6 L 51 1 M 22 11 L 51 15" />
    <ellipse className="hiss-play-cat-paw" cx="-19" cy="43" rx="13" ry="7" />
    <ellipse className="hiss-play-cat-paw" cx="18" cy="43" rx="13" ry="7" />
  </g>;
}

export default function HissPlay(props: Props) {
  if (!props.view.hissPlay) return null;
  return <HissSurface key={`${props.view.runId}:${props.view.branchId}:${props.view.revision}`} {...props} play={props.view.hissPlay} />;
}

function HissSurface({ view, play, disabled, onAction }: Props & { play: HissState }) {
  const id = useId();
  const [draft, setDraft] = useState<Pose>(() => poseOf(play));
  const [binding, setBinding] = useState<Binding>(play.binding ?? 'back');
  const ended = view.status === 'ended';
  const locked = disabled || view.status !== 'ready';
  const dirty = !ended && controls.some(control => draft[control.key] !== play[control.key]);
  const pose = ended ? play : draft;
  const sample = view.visibleEvents.find(event => event.eventId === play.sampleEventId);

  function changePose(key: keyof Pose, value: number) {
    if (locked || !Number.isFinite(value)) return;
    setDraft(previous => ({ ...previous, [key]: Math.max(0, Math.min(100, Math.round(value))) }));
  }

  function commitPose() {
    if (locked || !dirty) return;
    onAction('hiss_pose', { distance: String(draft.distance), volume: String(draft.volume), toyX: String(draft.toyX) });
  }

  function commitBinding() {
    if (locked || !play.sampleEventId) return;
    onAction('hiss_bind', { binding, sampleEventId: play.sampleEventId });
  }

  return <section className="hiss-play" aria-labelledby={`${id}-title`} data-ended={ended}>
    <header className="hiss-play-heading">
      <div className="hiss-play-eyebrow"><span>矮柜前 / 空间排练</span><span role="status">{ended ? '已谢幕 · 只读' : disabled || view.status === 'pending' ? '等待服务器 · 草稿保留' : dirty ? '姿态草稿 · 未落位' : '已存姿态'}</span></div>
      <h2 id={`${id}-title`}>先站好，再听这一声</h2>
    </header>

    <figure className="hiss-play-scene" data-mood={play.mood} data-draft={dirty}>
      <div className="hiss-play-scene-label"><span>{dirty ? '位置预览 · 虚影为已存位置' : '已存位置'}</span><b>猫的状态：{moods[play.mood]}</b></div>
      <svg viewBox="0 0 640 360" role="img" aria-labelledby={`${id}-art-title ${id}-art-description`}>
        <title id={`${id}-art-title`}>猫在矮柜上，玩家站在柜前，逗猫棒悬在上方</title>
        <desc id={`${id}-art-description`}>距猫距离 {pose.distance}，玩具横向位置 {pose.toyX}。{dirty ? '位置只是草稿，尚未提交。' : '这是服务器已保存的位置。'}猫的状态仍为服务器确认的{moods[play.mood]}，不会因本地拖动而改变。</desc>
        <path className="hiss-play-room-wall" d="M 0 0 H 640 V 254 H 0 Z" />
        <path className="hiss-play-room-floor" d="M 0 254 H 640 V 360 H 0 Z" />
        <path className="hiss-play-room-rule" d="M 0 254 H 640 M 0 290 H 640 M 0 334 H 640 M 55 360 L 134 254 M 280 360 L 305 254 M 510 360 L 480 254" />
        <rect className="hiss-play-window-frame" x="63" y="31" width="132" height="124" rx="60" />
        <path className="hiss-play-window-light" d="M 74 138 V 90 A 55 55 0 0 1 184 90 V 138 Z" />
        <path className="hiss-play-window-rule" d="M 129 36 V 148 M 72 93 H 186" />
        <path className="hiss-play-wall-note" d="M 257 70 L 315 64 L 321 121 L 263 127 Z" />
        <path className="hiss-play-room-rule" d="M 271 82 L 301 79 M 274 94 L 306 91 M 277 106 L 294 104" />
        <ellipse className="hiss-play-shadow" cx="451" cy="305" rx="107" ry="12" />
        <rect className="hiss-play-cabinet" x="366" y="233" width="177" height="63" rx="4" />
        <path className="hiss-play-cabinet-line" d="M 374 296 V 307 M 535 296 V 307 M 454 238 V 291 M 382 242 H 438 V 284 H 382 Z M 469 242 H 528 V 284 H 469 Z" />
        <circle className="hiss-play-cabinet-knob" cx="426" cy="261" r="3" />
        <circle className="hiss-play-cabinet-knob" cx="481" cy="261" r="3" />
        <path className="hiss-play-distance-line" d={`M ${playerX(pose.distance)} 324 H 454`} />
        <Cat mood={play.mood} />
        {dirty && draft.distance !== play.distance && <Player x={playerX(play.distance)} ghost />}
        <Player x={playerX(pose.distance)} />
        {dirty && draft.toyX !== play.toyX && <g className="hiss-play-ghost" transform={`translate(${toyX(play.toyX)} 0)`}><path className="hiss-play-toy-string" d="M 0 42 V 129" /><ellipse className="hiss-play-toy-feather" cy="144" rx="9" ry="19" /></g>}
        <g className="hiss-play-toy" transform={`translate(${toyX(pose.toyX)} 0)`}>
          <path className="hiss-play-toy-stick" d="M -23 23 L 4 45" />
          <path className="hiss-play-toy-string" d="M 4 45 Q -8 88 0 129" />
          <path className="hiss-play-toy-feather" d="M 0 127 Q -21 139 -9 160 Q 7 157 0 127 M 0 128 Q 23 129 13 152 Q 2 151 0 128" />
          <circle className="hiss-play-toy-bell" cy="129" r="5" />
        </g>
      </svg>
      <figcaption>{dirty ? '只预览玩家与玩具的位置；猫还没有对这份草稿作出反应。' : '猫的姿态来自服务器回执，不进行本地情绪推测。'}</figcaption>
    </figure>

    <div className="hiss-play-tools">
      <section className="hiss-play-saved" aria-labelledby={`${id}-saved-title`}>
        <h3 id={`${id}-saved-title`}>已保存姿态</h3>
        <dl>{controls.map(control => <div key={control.key}><dt>{control.label}</dt><dd>{play[control.key]} / 100</dd></div>)}</dl>
        <p className="hiss-play-mood" role="status">服务器确认：<b>{moods[play.mood]}</b>{play.mood === 'hissing' && <span> · 持续哈气不算新的一声</span>}</p>
      </section>

      {!ended && <form className="hiss-play-pose-form" aria-labelledby={`${id}-pose-title`} onSubmit={event => { event.preventDefault(); commitPose(); }}>
        <fieldset className="hiss-play-fields" disabled={locked} aria-describedby={`${id}-rules`}>
          <legend id={`${id}-pose-title`}>1 / 调整姿态草稿</legend>
          <p className="hiss-play-note" id={`${id}-rules`}>离太近或虚拟音量高会产生哈气；退远并安静下来可解除。把玩具放在右侧，可以吸引注意。拖动或用方向键微调，按「落位并观察」才提交。</p>
          {controls.map(control => <div className="hiss-play-control" key={control.key}>
            <label htmlFor={`${id}-${control.key}`}>{control.label}<output htmlFor={`${id}-${control.key}`}>{draft[control.key]} / 100</output></label>
            <input id={`${id}-${control.key}`} name={control.key} type="range" min={0} max={100} step={1} value={draft[control.key]} aria-describedby={`${id}-${control.key}-scale`} onChange={event => changePose(control.key, event.currentTarget.valueAsNumber)} />
            <div className="hiss-play-scale" id={`${id}-${control.key}-scale`}><span>{control.low}</span><span>{control.high}</span></div>
          </div>)}
        </fieldset>
        <div className="hiss-play-actions">
          <button type="button" disabled={locked || !dirty} onClick={() => { if (!locked) setDraft(poseOf(play)); }}>还原已存姿态</button>
          <button className="hiss-play-primary" type="submit" data-action="hiss_pose" disabled={locked || !dirty}>落位并观察</button>
        </div>
        <p className="hiss-play-note" role="status">{dirty ? '有未提交的姿态草稿。猫的情绪和样本都以服务器回执为准。' : '姿态没有变化；调整任意滑杆后才能落位。'}</p>
      </form>}

      <section className="hiss-play-sample" aria-labelledby={`${id}-sample-title`}>
        <h3 id={`${id}-sample-title`}>剧内样本 / 声控快捷键</h3>
        <p className="hiss-play-note">没有麦克风采样，也没有真实声音识别。这里只使用服务器提供的剧内预制样本。</p>
        <div className="hiss-play-sample-card" role="status">
          <b>{play.sampleEventId ? '服务器已获一声哈气' : '还没有可录入的哈气样本'}</b>
          <p>{play.sampleEventId ? sample?.text ?? '剧内预制哈气样本已可用。' : '先调整姿态并落位，等待服务器产生一声哈气。'}</p>
        </div>
        <p className="hiss-play-binding-status" role="status">已存绑定：{play.binding ? bindings[play.binding] : '尚未绑定'}<br />{ended ? '演出已结束，保留服务器最终状态。' : play.armed ? '已松开，等待下一声新哈。' : '尚未待命。选择快捷键还不等于录入。'}</p>
        {!ended && <form className="hiss-play-bind-form" aria-labelledby={`${id}-bind-title`} onSubmit={event => { event.preventDefault(); commitBinding(); }}>
          <label className="hiss-play-field" id={`${id}-bind-title`} htmlFor={`${id}-binding`}>2 / 为这声哈选择快捷键
            <select id={`${id}-binding`} name="binding" value={binding} disabled={locked} aria-describedby={`${id}-binding-help`} onChange={event => {
              const value = event.target.value;
              if (!locked && (value === 'back' || value === 'cover' || value === 'duet')) setBinding(value);
            }}>
              {(Object.keys(bindings) as Binding[]).map(value => <option key={value} value={value}>{bindings[value]}</option>)}
            </select>
          </label>
          <p className="hiss-play-note" id={`${id}-binding-help`}>绑定不会立即触发；下一声新哈才会触发，持续哈气不会反复触发。先退远、安静，解除哈气，再试新的落位。</p>
          {dirty && <p className="hiss-play-note">录入只提交绑定，不保存上方姿态草稿；新的服务器回执会重置草稿。</p>}
          <button className="hiss-play-primary" type="submit" data-action="hiss_bind" disabled={locked || !play.sampleEventId}>录入这声并松开</button>
        </form>}
      </section>
    </div>
  </section>;
}
