import { type FormEvent, useEffect, useState } from "react";
import { addDays, repeatLabel } from "../../shared/dates.ts";
import { EXTERNAL_ICONS } from "../../shared/icons.ts";
import { callAction, type Step, type Task, type TaskEvent } from "./api.ts";
import { dateLabel, dateTimeLabel, localDateTimeLabel, sinceLabel } from "./format.ts";
import { useApp } from "./store.ts";
import {
  Ball, CategoryTag, Contact, DeliveryChip, DueChip, HolderPicker, IconPicker, Modal, Progress, type Wait, WaitChip, WaitFields, WatchFields,
} from "./ui.tsx";

export function TaskDetail({ task, onClose, onEdit }: { task: Task; onClose: () => void; onEdit: () => void }) {
  const { state, viewer, run, setToast, complete, pass, receive, remove, holderOf } = useApp();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const holder = holderOf(task.holderId);
  const done = task.status === "done";
  const remaining = task.steps.filter((s) => !s.done).length;
  // 手順の担当が替わるところで、タマも渡すように促す
  const nextOwner = holderOf(task.steps.find((s) => !s.done)?.holderId ?? null);
  const handOver = !done && nextOwner?.kind === "member" && nextOwner.id !== task.holderId ? nextOwner : null;

  async function skip() {
    const result = await run("skipTask", { id: task.id, version: task.version });
    if (result) setToast({ message: `今回を飛ばしました。次は${dateLabel(result.nextDueOn)}です`, tone: "ok" });
  }

  return (
    <Modal title={task.title} onClose={onClose}>
      <div className="card-meta">
        <DueChip task={task} />
        <CategoryTag id={task.categoryId} />
        {task.repeat && <span>🔁 {repeatLabel(task.repeat)}</span>}
        {task.doOn && <span>👟 {dateLabel(task.doOn)}{task.doTime && ` ${task.doTime}`}にやる</span>}
        {task.remindAt && <span>⏰ {localDateTimeLabel(task.remindAt)}にお知らせ</span>}
      </div>

      {!done && (
        <section className="where">
          <Ball holder={holder} size="l" />
          <div>
            <p className="where-name">
              {holder ? <>タマは <strong>{holder.name}</strong> に</> : <strong>持つ人は未定</strong>}
              <span className="since">{sinceLabel(task.ballSince, state.today)}</span>
            </p>
            <DeliveryChip task={task} />
            <WaitChip task={task} />
            {task.lastNote && <p className="bubble">{holderOf(task.lastNote.by)?.icon} {task.lastNote.message}</p>}
            {holder?.contact && <p className="contact"><Contact value={holder.contact} /></p>}
            {task.holderId === viewer.id && task.deliveringFrom !== null && (
              <button type="button" className="btn btn-small btn-primary" onClick={async () => { if (await receive(task)) onClose(); }}>📦 受け取る</button>
            )}
            {task.holderId !== viewer.id && (
              <button type="button" className="btn btn-small btn-primary" onClick={async () => { if (await pass(task, { toId: viewer.id, recall: task.deliveringFrom === viewer.id })) onClose(); }}>
                {task.deliveringFrom === viewer.id ? "↩️ 呼び戻す" : holder ? "🙌 受け取る" : "🙋 わたしが持つ"}
              </button>
            )}
          </div>
        </section>
      )}

      {!done && task.watcherId !== null && <Watch key={`${task.watcherId}-${task.followUpOn}`} task={task} watcherId={task.watcherId} />}

      <section>
        <h3>進捗</h3>
        {task.steps.length === 0 && !done ? (
          <div className="seg" role="group" aria-label="状態">
            <button type="button" aria-pressed={task.status === "todo"} onClick={() => run("setStatus", { id: task.id, status: "todo", dueOn: task.dueOn })}>未着手</button>
            <button type="button" aria-pressed={task.status === "doing"} onClick={() => run("setStatus", { id: task.id, status: "doing", dueOn: task.dueOn })}>進行中</button>
          </div>
        ) : (
          <Progress task={task} />
        )}
        <ul className="steps">
          {task.steps.map((s) => (
            <StepItem key={s.id} step={s} dueOn={task.dueOn} disabled={done} />
          ))}
        </ul>
        {handOver && (
          <p className="hand-over">
            次は{handOver.icon} {handOver.name}の番です
            <button type="button" className="btn btn-small" onClick={async () => { if (await pass(task, { toId: handOver.id })) onClose(); }}>
              {handOver.id === viewer.id ? "🙌 受け取る" : `⚽ ${handOver.name}に渡す`}
            </button>
          </p>
        )}
        {done ? (
          <>
            <button type="button" className="btn btn-wide" onClick={() => run("reopenTask", { id: task.id }, "完了を取り消しました")}>完了を取り消す</button>
            {task.repeat && <p className="hint">自動でできた次回分も一緒に取り消します。次回分に書いたひとことは、このタスクに残ります</p>}
          </>
        ) : (
          <button
            type="button"
            className={`btn btn-wide ${remaining > 0 ? "" : "btn-primary"}`}
            onClick={async () => {
              if (await complete(task)) onClose();
            }}
          >
            {remaining > 0 ? `手順を${remaining}つ残したまま完了にする` : "🎉 完了にする"}
          </button>
        )}
      </section>

      {!done && <PassForm key={task.holderId} task={task} onPassed={onClose} />}

      <Comment task={task} />

      {task.links.length > 0 && (
        <section>
          <h3>リンク・連絡先</h3>
          <ul className="links">{task.links.map((l, i) => <li key={i}><Contact value={l.value} label={l.label} /></li>)}</ul>
        </section>
      )}

      {task.note && (
        <section>
          <h3>メモ</h3>
          <p className="memo">{task.note}</p>
        </section>
      )}

      <History task={task} />

      <footer className="detail-foot">
        {!done && <button type="button" className="btn" onClick={onEdit}>内容を直す</button>}
        {!done && task.repeat && <button type="button" className="btn" onClick={skip}>⏭️ 今回だけ飛ばす</button>}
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

/** 外にあるタマの様子を聞く係。聞いてみた結果と、次に聞く日を一度に残せる */
function Watch({ task, watcherId: current }: { task: Task; watcherId: number }) {
  const { run, state, holderOf } = useApp();
  const watcher = holderOf(current);
  const [open, setOpen] = useState(false);
  const [watcherId, setWatcherId] = useState(current);
  const [date, setDate] = useState(task.followUpOn ?? "");
  const [message, setMessage] = useState("");
  const start = () => {
    // 聞く日が来ているなら、次に聞く日を入れておく
    if (!task.followUpOn || task.followUpOn <= state.today) setDate(addDays(state.today, 3));
    setOpen(true);
  };
  return (
    <section className="watch">
      <p>
        <span>👂 <strong>{watcher?.icon} {watcher?.name}</strong>が{task.followUpOn ? `${dateLabel(task.followUpOn)}に` : ""}様子を聞く</span>
        {!open && <button type="button" className="btn btn-small" onClick={start}>聞いた・変える</button>}
      </p>
      {open && (
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            const saved = await run("setWatch", { id: task.id, version: task.version, watcherId, followUpOn: date || null, message }, "保存しました");
            if (!saved) return;
            setMessage("");
            setOpen(false);
          }}
        >
          <label className="field">
            <span>聞いてみた結果（任意）</span>
            <input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} placeholder="例：来週には届くそう" />
          </label>
          <WatchFields name="watcher" watcherId={watcherId} followUpOn={date} onWatcher={setWatcherId} onDate={setDate} />
          <button type="submit" className="btn btn-primary">保存</button>
        </form>
      )}
    </section>
  );
}

function Comment({ task }: { task: Task }) {
  const { run } = useApp();
  const [message, setMessage] = useState("");
  return (
    <form
      className="comment"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run("addComment", { id: task.id, message }, "ひとことを残しました")) setMessage("");
      }}
    >
      <input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} required placeholder="💬 タマはそのままで、ひとこと残す" aria-label="ひとこと" />
      <button type="submit" className="btn">残す</button>
    </form>
  );
}

function StepItem({ step, dueOn, disabled }: { step: Step; dueOn: string | null; disabled: boolean }) {
  const { run, holderOf } = useApp();
  const owner = holderOf(step.holderId);
  // 保存を待つ間も、押した結果をすぐ見せる
  const [pending, setPending] = useState<boolean | null>(null);
  async function change(done: boolean) {
    if (pending !== null) return;
    setPending(done);
    await run("setStep", { stepId: step.id, done, dueOn });
    setPending(null);
  }
  return (
    <li>
      <label>
        <input type="checkbox" checked={pending ?? step.done} disabled={disabled} onChange={(e) => change(e.target.checked)} />
        <span>{step.title}</span>
        {(owner || step.dueOn) && (
          <small>{owner && `${owner.icon} ${owner.name}`} {step.dueOn && `${dateLabel(step.dueOn)}まで`}</small>
        )}
      </label>
    </li>
  );
}

function PassForm({ task, onPassed }: { task: Task; onPassed: () => void }) {
  const { state, viewer, partner, pass, holderOf } = useApp();
  // 自分が受け取るのは上のボタンで行うので、ここには出さない
  const [toId, setToId] = useState<number | null | undefined>(task.holderId === partner.id ? undefined : partner.id);
  const [isNew, setIsNew] = useState(false);
  const [newName, setNewName] = useState("");
  const [newIcon, setNewIcon] = useState(EXTERNAL_ICONS[0] as string);
  const [message, setMessage] = useState("");
  const [wait, setWait] = useState<Wait>({ waitKind: null, waitFor: "" });
  const [watcherId, setWatcherId] = useState(viewer.id);
  const [followUpOn, setFollowUpOn] = useState(addDays(state.today, 3));
  const external = isNew || (toId !== undefined && holderOf(toId)?.kind === "external");

  async function submit(e: FormEvent) {
    e.preventDefault();
    const passed = await pass(task, {
      ...(isNew ? { newExternalName: newName, newExternalIcon: newIcon } : { toId }),
      message,
      ...(external && { ...wait, watcherId, followUpOn: followUpOn || null }),
    });
    if (passed) onPassed();
  }

  return (
    <form className="form pass" onSubmit={submit}>
      <h3>⚽ タマを渡す</h3>
      <HolderPicker
        name="pass-to"
        {...(task.holderId !== null && { none: "どちらでも（未定）" })}
        holders={state.holders.filter((h) => !h.archived && h.id !== task.holderId && h.id !== viewer.id)}
        value={isNew ? undefined : toId}
        onChange={(id) => {
          setToId(id);
          setIsNew(false);
        }}
      />
      <label className="pick pick-new">
        <input type="radio" name="pass-to" checked={isNew} onChange={() => setIsNew(true)} />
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
      {(isNew || toId !== undefined) && (
        <>
          <label className="field">
            <span>ひとこと（任意）</span>
            <input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} placeholder={external ? "例：写真を送って相談した" : "例：確認お願い"} />
          </label>
          {external && <WaitFields value={wait} onChange={setWait} />}
          {external && <WatchFields name="pass-watcher" watcherId={watcherId} followUpOn={followUpOn} onWatcher={setWatcherId} onDate={setFollowUpOn} />}
          <button type="submit" className="btn btn-wide">{!isNew && toId === null ? "❔ 未定に戻す" : "⚽ 渡す"}</button>
        </>
      )}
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
  }, [task.id, task.version, task.lastEventId]);

  const name = (id: number | null) => holderOf(id)?.name ?? "未定";
  const describe = (e: TaskEvent) => {
    const actor = holderOf(e.actorId)?.name;
    switch (e.type) {
      case "created":
        return `✨ ${actor}が作成（最初に持つ人：${name(e.toId)}）`;
      case "repeated":
        return `🔁 前の回が終わり、この回ができました（持つ人：${name(e.toId)}）`;
      case "passed":
        return `⚽ ${name(e.fromId)} → ${name(e.toId)}`;
      case "received":
        return `🤝 ${actor}が受け取り`;
      case "comment":
        return `💬 ${actor}`;
      case "step_done":
        return `☑️ ${actor}がチェック`;
      case "step_undone":
        return `⬜ ${actor}がチェックを外した`;
      case "due_changed":
        return `📅 ${actor}が期限を変更`;
      case "edited":
        return `✏️ ${actor}が変更`;
      case "watch_changed":
        return `👂 ${e.toId === null ? `${actor}が様子を聞く日を変更` : `様子を聞く人が${name(e.toId)}に`}`;
      case "skipped":
        return `⏭️ ${actor}がこの回を飛ばした`;
      case "done":
        return `🎉 ${actor}が完了`;
      case "reopened":
        return `↩️ ${actor}が完了を取り消し`;
    }
  };
  const quoted = new Set<TaskEvent["type"]>(["created", "repeated", "passed", "comment"]);
  const detail = (e: TaskEvent) =>
    e.message && (quoted.has(e.type) ? `「${e.message}」` : `：${e.message.replace(/\d{4}-\d{2}-\d{2}/g, dateLabel)}`);
  const rounds = [...new Set(events?.map((e) => e.taskId))];

  return (
    <section>
      <h3>これまでの動き</h3>
      <p className="hint">作成：{holderOf(task.createdBy)?.name}{task.doneBy !== null && `　完了：${name(task.doneBy)}`}</p>
      {failed && <p className="empty">履歴を読み込めませんでした</p>}
      {rounds.map((taskId) => {
        const items = events?.filter((e) => e.taskId === taskId) ?? [];
        const due = items[0]?.dueOn;
        return (
          <div key={taskId}>
            {rounds.length > 1 && <h4>{taskId === task.id ? "この回" : "前の回"}{due && `（${dateLabel(due)}が期限）`}</h4>}
            <ol className="history">
              {items.map((e) => (
                <li key={e.id}>
                  <time className="num">{dateTimeLabel(e.at)}</time>
                  <span>{describe(e)}{detail(e)}</span>
                </li>
              ))}
            </ol>
          </div>
        );
      })}
    </section>
  );
}
