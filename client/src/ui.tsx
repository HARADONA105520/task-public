import { type ReactNode, useLayoutEffect, useRef } from "react";
import { repeatLabel } from "../../shared/dates.ts";
import type { Holder, Task } from "./api.ts";
import { dateLabel, dueInfo, sinceLabel } from "./format.ts";
import { useApp } from "./store.ts";

export function Ball({ holder, size = "m" }: { holder: Holder | undefined; size?: "s" | "m" | "l" }) {
  const { ballClass } = useApp();
  return (
    <span className={`ball ball-${size} ${ballClass(holder)}`} aria-hidden="true">
      {[...(holder?.name ?? "?")][0]}
    </span>
  );
}

export function DueChip({ task }: { task: Task }) {
  const { state } = useApp();
  if (!task.dueOn) return <span className="due due-none">期限なし</span>;
  if (task.status === "done") return <span className="due due-none">{dateLabel(task.dueOn)}</span>;
  const { label, tone } = dueInfo(task.dueOn, state.today);
  return (
    <span className={`due due-${tone}`}>
      <strong>{label}</strong> {dateLabel(task.dueOn)}
    </span>
  );
}

export function CategoryTag({ id }: { id: number | null }) {
  const category = useApp().categoryOf(id);
  if (!category) return null;
  return (
    <span className="category">
      <i style={{ background: category.color }} />
      {category.name}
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
    <span className="progress">
      <progress value={done} max={total} aria-label="進捗" />
      <span className="num">
        {done}/{total}
      </span>
    </span>
  );
}

export function TaskCard({ task, showHolder = false }: { task: Task; showHolder?: boolean }) {
  const { state, viewer, openTask, holderOf, complete, run } = useApp();
  const holder = holderOf(task.holderId);
  const nextStep = task.steps.find((s) => !s.done);
  const done = task.status === "done";
  const needsFollowUp = !done && task.followUpOn !== null && task.followUpOn <= state.today;
  return (
    <article className={`card ${done ? "card-done" : ""}`}>
      <button type="button" className="card-main" onClick={() => openTask(task.id)}>
        {showHolder && <Ball holder={holder} />}
        <span className="card-body">
          <span className="card-title">{task.title}</span>
          <span className="card-meta">
            <DueChip task={task} />
            <CategoryTag id={task.categoryId} />
            {task.repeat && <span className="repeat">↻ {repeatLabel(task.repeat)}</span>}
          </span>
          {!done && task.ballNote && <span className="note">「{task.ballNote}」</span>}
          {!done && task.followUpOn && (
            <span className={needsFollowUp ? "follow follow-now" : "follow"}>
              {holderOf(task.watcherId)?.name}が{dateLabel(task.followUpOn)}に様子を聞く
            </span>
          )}
          <span className="card-progress">
            <Progress task={task} />
            {!done && nextStep && <span className="next-step">次：{nextStep.title}</span>}
          </span>
          {!done && (
            <span className="since">
              {holder?.name}に {sinceLabel(task.ballSince, state.today)}
            </span>
          )}
        </span>
      </button>
      {!done && (
        <div className="card-actions">
          {task.holderId !== viewer.id && (
            <button
              type="button"
              className="btn btn-small"
              onClick={() => run("passTask", { id: task.id, version: task.version, toId: viewer.id }, "タマを受け取りました")}
            >
              受け取る
            </button>
          )}
          <button type="button" className="btn btn-small" onClick={() => openTask(task.id)}>
            渡す
          </button>
          {!nextStep && (
            <button type="button" className="btn btn-small btn-primary" onClick={() => complete(task.id)}>
              完了
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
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
        <h2>{title}</h2>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          閉じる
        </button>
      </header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

export function HolderPicker({
  holders,
  value,
  onChange,
  name,
}: {
  holders: Holder[];
  value: number | null;
  onChange: (id: number) => void;
  name: string;
}) {
  return (
    <div className="picker">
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
