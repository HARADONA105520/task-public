import { type ReactNode, useLayoutEffect, useRef } from "react";
import { repeatLabel } from "../../shared/dates.ts";
import { DEFAULT_TASK_ICON, ICON_NAMES } from "../../shared/icons.ts";
import { WAIT_KINDS, WAIT_LABELS, type WaitKind } from "../../shared/waits.ts";
import { alertsOf } from "../../shared/alerts.ts";
import type { Holder, Task } from "./api.ts";
import { dateLabel, dueInfo, stuckDays } from "./format.ts";
import { useApp } from "./store.ts";

export function Ball({ holder, size = "m" }: { holder: Holder | undefined; size?: "s" | "m" | "l" }) {
  const { ballClass } = useApp();
  return (
    <span className={`ball ball-${size} ${ballClass(holder)}`} aria-hidden="true">
      {holder?.icon ?? "❔"}
    </span>
  );
}

/** タスクのタマ：色で持ち主、絵でカテゴリを表す */
export function TaskBall({ task, holder, small = false }: { task: Task; holder?: Holder | undefined; small?: boolean }) {
  const { ballClass, holderOf, categoryOf } = useApp();
  return (
    <span className={`ball ${small ? "ball-s" : "ball-m"} ${ballClass(holder ?? holderOf(task.holderId))}`} aria-hidden="true">
      {categoryOf(task.categoryId)?.icon ?? DEFAULT_TASK_ICON}
    </span>
  );
}

export function DueChip({ task }: { task: Task }) {
  const { state } = useApp();
  if (!task.dueOn) return <span className="due due-none">期限なし</span>;
  if (task.status === "done") return <span className="due due-none">{dateLabel(task.dueOn)}</span>;
  const { label, tone } = dueInfo(task.dueOn, task.dueTime, state.now);
  return (
    <span className={`due due-${tone}`}>
      <strong>{label}</strong> {dateLabel(task.dueOn)}{task.dueTime && ` ${task.dueTime}`}
    </span>
  );
}

export function CategoryTag({ id }: { id: number | null }) {
  const category = useApp().categoryOf(id);
  if (!category) return null;
  return (
    <span className="category" style={{ borderColor: category.color }}>
      {category.icon} {category.name}
    </span>
  );
}

const STATUS_LABEL = { todo: "未着手", doing: "進行中", done: "完了" } as const;

export function Progress({ task }: { task: Task }) {
  const total = task.steps.length;
  if (total === 0 || task.status === "done") {
    return <span className={`status status-${task.status}`}>{STATUS_LABEL[task.status]}</span>;
  }
  const done = task.steps.filter((s) => s.done).length;
  return (
    <span className="trail" role="img" aria-label={`進捗 ${done}/${total}`}>
      {/* 手順が多いときは、点が並びきらないので棒にする */}
      {total <= 10 ? (
        task.steps.map((s, i) => <i key={s.id} className={i < done ? "on" : ""} />)
      ) : (
        <progress value={done} max={total} />
      )}
      <span aria-hidden="true">{done === total ? "🎉" : "🏁"}</span>
      <span className="num">
        {done}/{total}
      </span>
    </span>
  );
}

/** 何を待っているか */
export function WaitChip({ task }: { task: Task }) {
  if (!task.waitKind && !task.waitFor) return null;
  const kind = task.waitKind && task.waitKind !== "other" ? WAIT_LABELS[task.waitKind] : "待ち";
  return <span className="wait">⏳ {kind}{task.waitFor && `：${task.waitFor}`}</span>;
}

/** 渡したタマを、相手が受け取ったかどうか */
export function DeliveryChip({ task }: { task: Task }) {
  const { viewer, holderOf } = useApp();
  if (task.deliveringFrom === null) return null;
  return <span className="delivery-chip">📦 {task.holderId === viewer.id ? `${holderOf(task.deliveringFrom)?.name}から届いています` : "配達中（まだ受け取っていません）"}</span>;
}

export function TaskCard({ task, showHolder = false }: { task: Task; showHolder?: boolean }) {
  const { state, viewer, openTask, holderOf, complete, pass, receive } = useApp();
  const stuck = stuckDays(task.ballSince, state.today);
  const holder = holderOf(task.holderId);
  const nextStep = task.steps.find((s) => !s.done);
  const done = task.status === "done";
  const watcher = holderOf(task.watcherId);
  const needsFollowUp = task.watcherId !== null && alertsOf(task, state.now).includes("follow");
  return (
    <article className={`card ${done ? "card-done" : ""}`}>
      <button type="button" className="card-main" onClick={() => openTask(task.id)}>
        <TaskBall task={task} />
        <span className="card-body">
          <span className="card-title">{task.title}</span>
          <span className="card-meta">
            <DueChip task={task} />
            {showHolder && <span className="who">{holder ? `${holder.icon} ${holder.name}` : "❔ 未定"}</span>}
            <CategoryTag id={task.categoryId} />
            {task.repeat && <span>🔁 {repeatLabel(task.repeat)}</span>}
            {!done && task.doOn && <span>👟 {dateLabel(task.doOn)}にやる</span>}
            {!done && stuck !== null && <span>🐌 {stuck}日そのまま</span>}
            {done && <span>✓ {holderOf(task.doneBy)?.name}が完了</span>}
          </span>
          {!done && <DeliveryChip task={task} />}
          {!done && <WaitChip task={task} />}
          {!done && watcher && (
            <span className={needsFollowUp ? "follow follow-now" : "follow"}>
              👂 {watcher.icon} {watcher.name}が{task.followUpOn ? `${dateLabel(task.followUpOn)}に` : ""}様子を聞く
            </span>
          )}
          {!done && task.lastNote && <span className="bubble">{holderOf(task.lastNote.by)?.icon} {task.lastNote.message}</span>}
        </span>
      </button>
      {!done && (
        <div className="card-actions">
          {(task.steps.length > 0 || task.status === "doing") && (
            <span className="card-progress">
              <Progress task={task} />
              {nextStep && <span className="next-step">👉 {holderOf(nextStep.holderId)?.icon} {nextStep.title}</span>}
            </span>
          )}
          {task.deliveringFrom !== null && task.holderId === viewer.id ? (
            <button type="button" className="btn btn-small" onClick={() => receive(task)}>📦 受け取る</button>
          ) : task.holderId === viewer.id ? (
            <button type="button" className="btn btn-small" onClick={() => openTask(task.id)}>渡す</button>
          ) : (
            <button type="button" className="btn btn-small" onClick={() => pass(task, { toId: viewer.id, recall: task.deliveringFrom === viewer.id })}>
              {task.holderId === null ? "🙋 わたしが持つ" : task.deliveringFrom === viewer.id ? "↩️ 呼び戻す" : "🙌 受け取る"}
            </button>
          )}
          {!nextStep && (
            <button type="button" className="btn btn-small btn-primary" onClick={() => complete(task)}>
              ✓ 完了
            </button>
          )}
        </div>
      )}
    </article>
  );
}

/** 開けるもの（URL・電話・メール）だけリンクにし、それ以外は文字のまま見せる */
export function Contact({ value, label }: { value: string; label?: string }) {
  const text = label || value;
  if (/^https?:\/\//i.test(value)) return <a href={value} target="_blank" rel="noopener noreferrer">🔗 {text}</a>;
  if (/^\+?[\d\-() ]{3,20}$/.test(value)) return <a href={`tel:${value.replace(/[^\d+]/g, "")}`}>📞 {label ? `${label} ` : ""}{value}</a>;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return <a href={`mailto:${encodeURIComponent(value).replace("%40", "@")}`}>✉️ {text}</a>;
  return <span>📎 {label ? `${label}：` : ""}{value}</span>;
}

/** 日付と、任意の時刻 */
export function DateTimeField(props: {
  label: string;
  date: string;
  time: string;
  onDate: (v: string) => void;
  onTime: (v: string) => void;
}) {
  const { label, date, time, onDate, onTime } = props;
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      <div className="date-time">
        <input type="date" value={date} onChange={(e) => onDate(e.target.value)} aria-label={`${label}の日付`} />
        <input type="time" value={time} disabled={!date} onChange={(e) => onTime(e.target.value)} aria-label={`${label}の時刻（任意）`} />
      </div>
    </fieldset>
  );
}

export type Wait = { waitKind: WaitKind | null; waitFor: string };

export function WaitFields({ value, onChange }: { value: Wait; onChange: (value: Wait) => void }) {
  return (
    <div className="field-pair">
      <label className="field">
        <span>待ちの状態</span>
        <select value={value.waitKind ?? ""} onChange={(e) => onChange({ ...value, waitKind: (e.target.value || null) as WaitKind | null })}>
          <option value="">待っていない</option>
          {WAIT_KINDS.map((k) => <option key={k} value={k}>{WAIT_LABELS[k]}</option>)}
        </select>
      </label>
      <label className="field">
        <span>何を待っているか（任意）</span>
        <input value={value.waitFor} onChange={(e) => onChange({ ...value, waitFor: e.target.value })} maxLength={60} placeholder="例：修理代の見積もり" />
      </label>
    </div>
  );
}

/** 家族の外にタマがある間、様子を聞く人と日 */
export function WatchFields(props: {
  name: string;
  watcherId: number;
  followUpOn: string;
  onWatcher: (id: number) => void;
  onDate: (date: string) => void;
}) {
  const { state } = useApp();
  return (
    <>
      <fieldset>
        <legend>👂 様子を聞く人</legend>
        <HolderPicker name={props.name} holders={state.holders.filter((h) => h.kind === "member")} value={props.watcherId} onChange={(id) => id !== null && props.onWatcher(id)} />
      </fieldset>
      <label className="field">
        <span>様子を聞く日</span>
        <input type="date" value={props.followUpOn} onChange={(e) => props.onDate(e.target.value)} />
        {!props.followUpOn && <small>決めないときは、7日たったらお知らせに出ます</small>}
      </label>
    </>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { toast } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  // 画面から消える前に close() を呼ぶと、開く前にいた場所へフォーカスが戻る（useEffect では間に合わない）
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="modal-head">
        <h2 tabIndex={-1}>{title}</h2>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          閉じる
        </button>
      </header>
      <div className="modal-body">{children}</div>
      {/* 開いている間は、ダイアログの外の知らせが読み上げられない */}
      <p className="sr-only" role="status">{toast?.message}</p>
    </dialog>
  );
}

/** 人を選ぶ。none を渡すと「未定」などの選択肢（null）が先頭に増える。value が undefined なら、まだ選んでいない */
export function HolderPicker({
  holders,
  value,
  onChange,
  name,
  none,
}: {
  holders: Holder[];
  value: number | null | undefined;
  onChange: (id: number | null) => void;
  name: string;
  none?: string;
}) {
  return (
    <div className="picker">
      {none && (
        <label className="pick">
          <input type="radio" name={name} checked={value === null} onChange={() => onChange(null)} />
          <Ball holder={undefined} size="s" />
          {none}
        </label>
      )}
      {holders.map((h) => (
        <label key={h.id} className="pick">
          <input type="radio" name={name} checked={value === h.id} onChange={() => onChange(h.id)} />
          <Ball holder={h} size="s" />
          {h.name}
        </label>
      ))}
    </div>
  );
}

export function IconPicker({ icons, value, onChange, label }: { icons: string[]; value: string; onChange: (icon: string) => void; label: string }) {
  return (
    <select className="icon-picker" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {icons.map((i) => <option key={i} value={i}>{i} {ICON_NAMES[i]}</option>)}
    </select>
  );
}
