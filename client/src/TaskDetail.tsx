import { type FormEvent, useEffect, useState } from "react";
import { repeatLabel } from "../../shared/dates.ts";
import { EXTERNAL_ICONS } from "../../shared/icons.ts";
import { callAction, type Step, type Task, type TaskEvent } from "./api.ts";
import { dateLabel, dateTimeLabel, sinceLabel } from "./format.ts";
import { useApp } from "./store.ts";
import { Ball, CategoryTag, DueChip, HolderPicker, IconPicker, Modal, Progress } from "./ui.tsx";

export function TaskDetail({ task, onClose, onEdit }: { task: Task; onClose: () => void; onEdit: () => void }) {
  const { state, run, complete, remove, holderOf } = useApp();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const holder = holderOf(task.holderId);
  const done = task.status === "done";
  const remaining = task.steps.filter((s) => !s.done).length;

  return (
    <Modal title={task.title} onClose={onClose}>
      <div className="card-meta">
        <DueChip task={task} />
        <CategoryTag id={task.categoryId} />
        {task.repeat && <span className="repeat">🔁 {repeatLabel(task.repeat)}</span>}
      </div>

      {!done && (
        <section className="where">
          <Ball holder={holder} size="l" />
          <div>
            <p className="where-name">
              タマは <strong>{holder?.name}</strong> に
              <span className="since">{sinceLabel(task.ballSince, state.today)}</span>
            </p>
            {task.ballNote && <p className="bubble">{task.ballNote}</p>}
            {holder?.kind === "external" && (
              <FollowUpEdit key={task.followUpOn} task={task} />
            )}
          </div>
        </section>
      )}

      <section>
        <h3>進捗</h3>
        {task.steps.length === 0 && !done ? (
          <div className="seg" role="group" aria-label="状態">
            <button type="button" aria-pressed={task.status === "todo"} onClick={() => run("setStatus", { id: task.id, status: "todo" })}>未着手</button>
            <button type="button" aria-pressed={task.status === "doing"} onClick={() => run("setStatus", { id: task.id, status: "doing" })}>進行中</button>
          </div>
        ) : (
          <Progress task={task} />
        )}
        <ul className="steps">
          {task.steps.map((s) => (
            <StepItem key={s.id} step={s} disabled={done} />
          ))}
        </ul>
        {done ? (
          <button type="button" className="btn btn-wide" onClick={() => run("reopenTask", { id: task.id }, "完了を取り消しました")}>完了を取り消す</button>
        ) : (
          <button
            type="button"
            className={`btn btn-wide ${remaining > 0 ? "" : "btn-primary"}`}
            onClick={async () => {
              if (await complete(task.id)) onClose();
            }}
          >
            {remaining > 0 ? `手順を${remaining}つ残したまま完了にする` : "🎉 完了にする"}
          </button>
        )}
      </section>

      {!done && <PassForm key={task.holderId} task={task} onPassed={onClose} />}

      {task.note && (
        <section>
          <h3>メモ</h3>
          <p className="memo">{task.note}</p>
        </section>
      )}

      <History task={task} />

      <footer className="detail-foot">
        {!done && <button type="button" className="btn" onClick={onEdit}>内容を直す</button>}
        {confirmDelete ? (
          <>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => remove(task)}
            >
              {task.repeat && !done ? "今後の繰り返しも含めて削除" : "本当に削除する"}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setConfirmDelete(false)}>やめる</button>
          </>
        ) : (
          <button type="button" className="btn btn-quiet" onClick={() => setConfirmDelete(true)}>削除</button>
        )}
      </footer>
    </Modal>
  );
}

function FollowUpEdit({ task }: { task: Task }) {
  const { run, holderOf } = useApp();
  // 日付は1文字ずつ入力されるので、途中の値を保存しないように「保存」を押すまで画面側だけで持つ
  const [date, setDate] = useState(task.followUpOn ?? "");
  return (
    <form
      className="follow-edit"
      onSubmit={(e) => {
        e.preventDefault();
        void run("setFollowUp", { id: task.id, version: task.version, followUpOn: date || null }, "様子を聞く日を変えました");
      }}
    >
      <label>
        {holderOf(task.watcherId)?.icon}👂 様子を聞く日 <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {date !== (task.followUpOn ?? "") && <button type="submit" className="btn btn-small btn-primary">保存</button>}
    </form>
  );
}

function StepItem({ step, disabled }: { step: Step; disabled: boolean }) {
  const { run } = useApp();
  // 保存を待つ間も、押した結果をすぐ見せる
  const [pending, setPending] = useState<boolean | null>(null);
  async function change(done: boolean) {
    if (pending !== null) return;
    setPending(done);
    await run("setStep", { stepId: step.id, done });
    setPending(null);
  }
  return (
    <li>
      <label>
        <input type="checkbox" checked={pending ?? step.done} disabled={disabled} onChange={(e) => change(e.target.checked)} />
        <span>{step.title}</span>
      </label>
    </li>
  );
}

const NEW_EXTERNAL = -1;

function PassForm({ task, onPassed }: { task: Task; onPassed: () => void }) {
  const { state, viewer, partner, pass, holderOf } = useApp();
  const [toId, setToId] = useState(task.holderId === viewer.id ? partner.id : viewer.id);
  const [newName, setNewName] = useState("");
  const [newIcon, setNewIcon] = useState(EXTERNAL_ICONS[0] as string);
  const [message, setMessage] = useState("");
  const [followUpOn, setFollowUpOn] = useState("");
  const isNew = toId === NEW_EXTERNAL;
  const external = isNew || holderOf(toId)?.kind === "external";

  async function submit(e: FormEvent) {
    e.preventDefault();
    const passed = await pass(task, {
      ...(isNew ? { newExternalName: newName, newExternalIcon: newIcon } : { toId }),
      message,
      followUpOn: (external && followUpOn) || null,
    });
    if (passed) onPassed();
  }

  return (
    <form className="form pass" onSubmit={submit}>
      <h3>タマを渡す</h3>
      <HolderPicker name="pass-to" holders={state.holders.filter((h) => !h.archived && h.id !== task.holderId)} value={toId} onChange={setToId} />
      <label className="pick pick-new">
        <input type="radio" name="pass-to" checked={isNew} onChange={() => setToId(NEW_EXTERNAL)} />
        ＋ 新しい渡し先
      </label>
      {isNew && (
        <div className="new-external">
          <IconPicker icons={EXTERNAL_ICONS} value={newIcon} onChange={setNewIcon} label="渡し先の絵文字" />
          <label className="field">
            <span>渡し先の名前</span>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} required maxLength={20} autoFocus placeholder="例：小児科" />
          </label>
        </div>
      )}
      <label className="field">
        <span>ひとこと（任意）</span>
        <input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={100} placeholder={external ? "例：返事待ち" : "例：確認お願い"} />
      </label>
      {external && (
        <label className="field">
          <span>様子を聞く日（任意）</span>
          <input type="date" value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} />
        </label>
      )}
      <button type="submit" className="btn btn-wide">{toId === viewer.id ? "🙌 受け取る" : "⚽ 渡す"}</button>
    </form>
  );
}

function History({ task }: { task: Task }) {
  const { holderOf } = useApp();
  const [events, setEvents] = useState<TaskEvent[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    callAction(null, "getHistory", { taskId: task.id }).then(
      (r) => {
        if (!current) return;
        setEvents(r.events);
        setFailed(false);
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [task.id, task.version]);

  const describe = (e: TaskEvent) => {
    const actor = holderOf(e.actorId)?.name;
    switch (e.type) {
      case "created":
        return `${actor}が作成（タマは${holderOf(e.toId)?.name}から）`;
      case "passed":
        return `${holderOf(e.fromId)?.name} → ${holderOf(e.toId)?.name}`;
      case "done":
        return `${actor}が完了`;
      case "reopened":
        return `${actor}が完了を取り消し`;
      case "due_changed":
        return `${actor}が期限を変更`;
    }
  };
  const detail = (e: TaskEvent) =>
    e.type === "due_changed" ? e.message.replace(/\d{4}-\d{2}-\d{2}/g, dateLabel) : e.message && `「${e.message}」`;

  return (
    <section>
      <h3>これまでの動き</h3>
      {failed && <p className="empty">履歴を読み込めませんでした</p>}
      <ol className="history">
        {events?.map((e) => (
          <li key={e.id}>
            <time className="num">{dateTimeLabel(e.at)}</time>
            <span>
              {describe(e)} {detail(e)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
