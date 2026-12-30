import { type FormEvent, useRef, useState } from "react";
import { addDays } from "../../shared/dates.ts";
import type { Task } from "./api.ts";
import { fromDraft, RepeatFields, toDraft } from "./RepeatFields.tsx";
import { useApp } from "./store.ts";
import { DateTimeField, HolderPicker, Modal, type Wait, WaitFields, WatchFields } from "./ui.tsx";

type StepDraft = { key: number; id?: number; title: string; holderId: number | null; dueOn: string };
type LinkDraft = { key: number; label: string; value: string };

type Props = { task?: Task; dueOn?: string; onClose: () => void; onReload?: () => void };

export function TaskForm({ task, dueOn: initialDue, onClose, onReload }: Props) {
  const { state, viewer, run, holderOf } = useApp();
  // 開いた時点の版を覚えておき、編集中に相手が更新していたら保存時に気づけるようにする
  const [version, setVersion] = useState(task?.version);
  const [title, setTitle] = useState(task?.title ?? "");
  const [note, setNote] = useState(task?.note ?? "");
  const [categoryId, setCategoryId] = useState(task?.categoryId ?? null);
  const [dueOn, setDueOn] = useState(task?.dueOn ?? initialDue ?? "");
  const [dueTime, setDueTime] = useState(task?.dueTime ?? "");
  const [doOn, setDoOn] = useState(task?.doOn ?? "");
  const [doTime, setDoTime] = useState(task?.doTime ?? "");
  const [remindAt, setRemindAt] = useState(task?.remindAt ?? "");
  const [repeat, setRepeat] = useState(() => toDraft(task?.repeat ?? null));
  const [wait, setWait] = useState<Wait>({ waitKind: task?.waitKind ?? null, waitFor: task?.waitFor ?? "" });
  const [holderId, setHolderId] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [watcherId, setWatcherId] = useState(viewer.id);
  const [followUpOn, setFollowUpOn] = useState(addDays(state.today, 3));
  const [saving, setSaving] = useState(false);
  const nextKey = useRef(0);
  const draft = (): StepDraft => ({ key: nextKey.current++, title: "", holderId: null, dueOn: "" });
  const [steps, setSteps] = useState<StepDraft[]>(() =>
    (task?.steps ?? []).map((s) => ({ ...draft(), id: s.id, title: s.title, holderId: s.holderId, dueOn: s.dueOn ?? "" })),
  );
  const [stepDetails, setStepDetails] = useState(steps.some((s) => s.holderId !== null || s.dueOn));
  const changeStep = (key: number, part: Partial<StepDraft>) => setSteps(steps.map((x) => (x.key === key ? { ...x, ...part } : x)));
  const [links, setLinks] = useState<LinkDraft[]>(() => (task?.links ?? []).map((l) => ({ ...l, key: nextKey.current++ })));
  const changeLink = (key: number, part: Partial<LinkDraft>) => setLinks(links.map((x) => (x.key === key ? { ...x, ...part } : x)));
  const [openMore] = useState(remindAt !== "" || wait.waitKind !== null || wait.waitFor !== "" || links.length > 0);

  const changedByOther = task !== undefined && !saving && task.version !== version;

  /** 相手の更新を確認したうえで、いま入力している内容を優先する */
  function keepMine() {
    const existing = new Set(task?.steps.map((s) => s.id));
    // 相手が消した手順は、新しい手順として入れ直す
    setSteps(steps.map(({ id, ...s }) => (id !== undefined && existing.has(id) ? { ...s, id } : s)));
    setVersion(task?.version);
  }

  const external = holderOf(holderId)?.kind === "external";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    const filled = steps
      .filter((s) => s.title.trim())
      .map(({ id, title, holderId, dueOn }) => ({
        ...(id !== undefined && { id }),
        title,
        holderId: stepDetails ? holderId : null,
        dueOn: (stepDetails && dueOn) || null,
      }));
    const fields = {
      title,
      note,
      categoryId,
      links: links.filter((l) => l.value.trim()).map(({ label, value }) => ({ label, value })),
      doOn: doOn || null,
      doTime: (doOn && doTime) || null,
      dueOn: dueOn || null,
      dueTime: (dueOn && dueTime) || null,
      remindAt: remindAt || null,
      repeat: repeat && dueOn ? fromDraft(repeat) : null,
      ...wait,
    };
    const result = task
      ? await run(
          "updateTask",
          {
            ...fields,
            id: task.id,
            version: version as number,
            steps: filled,
          },
          "保存しました",
        )
      : await run(
          "createTask",
          { ...fields, holderId, message, watcherId, followUpOn: (external && followUpOn) || null, steps: filled },
          "タスクを追加しました",
        );
    setSaving(false);
    if (result) onClose();
  }

  return (
    <Modal title={task ? "タスクを直す" : "タスクを追加"} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>タスク名</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} data-autofocus />
        </label>

        {!task && (
          <fieldset>
            <legend>いまタマを持つ人</legend>
            <HolderPicker name="holder" none="どちらでも（未定）" holders={state.holders.filter((h) => !h.archived)} value={holderId} onChange={setHolderId} />
          </fieldset>
        )}
        {!task && external && (
          <>
            <WaitFields value={wait} onChange={setWait} />
            <WatchFields name="new-watcher" watcherId={watcherId} followUpOn={followUpOn} onWatcher={setWatcherId} onDate={setFollowUpOn} />
          </>
        )}
        {!task && holderId !== viewer.id && (
          <label className="field">
            <span>ひとこと（任意）</span>
            <input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} placeholder="例：手が空いたほうでお願い" />
          </label>
        )}

        <div className="field-pair">
          <DateTimeField label="👟 やる日" date={doOn} time={doTime} onDate={setDoOn} onTime={setDoTime} />
          <DateTimeField label="🏁 期限" date={dueOn} time={dueTime} onDate={setDueOn} onTime={setDueTime} />
        </div>
        <RepeatFields due={dueOn} value={repeat} onChange={setRepeat} />

        <label className="field">
          <span>カテゴリ</span>
          <select value={categoryId ?? ""} onChange={(e) => setCategoryId(Number(e.target.value) || null)}>
            <option value="">なし</option>
            {state.categories.filter((c) => !c.archived || c.id === categoryId).map((c) => (
              <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
            ))}
          </select>
        </label>

        <fieldset>
          <legend>手順（分けておくと進捗が見えます）</legend>
          {steps.map((s, i) => (
            <div key={s.key} className="step-edit">
              <input
                value={s.title}
                maxLength={80}
                aria-label={`手順${i + 1}`}
                autoFocus={s.id === undefined && s.title === ""}
                onChange={(e) => changeStep(s.key, { title: e.target.value })}
                onKeyDown={(e) => {
                  // 日本語の変換を確定する Enter では、行を増やさない（Safari では isComposing が false になるので 229 も見る）
                  if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
                  e.preventDefault();
                  if (s.title.trim()) setSteps([...steps.slice(0, i + 1), draft(), ...steps.slice(i + 1)]);
                }}
              />
              <button type="button" className="btn btn-quiet" aria-label={`手順${i + 1}を消す`} onClick={() => setSteps(steps.filter((x) => x.key !== s.key))}>
                ×
              </button>
              {stepDetails && (
                <div className="step-more">
                  <select value={s.holderId ?? ""} onChange={(e) => changeStep(s.key, { holderId: Number(e.target.value) || null })} aria-label={`手順${i + 1}の担当`}>
                    <option value="">担当なし</option>
                    {state.holders.filter((h) => !h.archived || h.id === s.holderId).map((h) => <option key={h.id} value={h.id}>{h.icon} {h.name}</option>)}
                  </select>
                  <input type="date" value={s.dueOn} onChange={(e) => changeStep(s.key, { dueOn: e.target.value })} aria-label={`手順${i + 1}の期限`} />
                </div>
              )}
            </div>
          ))}
          <div className="step-tools">
            <button type="button" className="btn btn-small" onClick={() => setSteps([...steps, draft()])}>＋ 手順を足す</button>
            {steps.length > 0 && (
              <label>
                <input type="checkbox" checked={stepDetails} onChange={(e) => setStepDetails(e.target.checked)} /> 担当と期限も決める
              </label>
            )}
          </div>
        </fieldset>

        <label className="field">
          <span>メモ</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} />
        </label>

        <details className="more" open={openMore}>
          <summary>⏰ お知らせ・⏳ 待ち・🔗 リンク</summary>
          <div className="form">
            <label className="field">
              <span>お知らせの日時</span>
              <input type="datetime-local" value={remindAt} onChange={(e) => setRemindAt(e.target.value.slice(0, 16))} />
              <small>時刻が来ると「今日やる」に出ます</small>
            </label>
            {(task || !external) && <WaitFields value={wait} onChange={setWait} />}
            <fieldset>
              <legend>リンク・連絡先（予約ページ、書類の置き場所、電話番号など）</legend>
              {links.map((l, i) => (
                <div key={l.key} className="link-edit">
                  <input value={l.label} maxLength={30} placeholder="名前" aria-label={`リンク${i + 1}の名前`} onChange={(e) => changeLink(l.key, { label: e.target.value })} />
                  <input value={l.value} maxLength={500} placeholder="URL・電話番号" aria-label={`リンク${i + 1}のURLや電話番号`} onChange={(e) => changeLink(l.key, { value: e.target.value })} />
                  <button type="button" className="btn btn-quiet" aria-label={`リンク${i + 1}を消す`} onClick={() => setLinks(links.filter((x) => x.key !== l.key))}>×</button>
                </div>
              ))}
              {links.length < 10 && (
                <button type="button" className="btn btn-small" onClick={() => setLinks([...links, { key: nextKey.current++, label: "", value: "" }])}>＋ リンク・連絡先を足す</button>
              )}
            </fieldset>
          </div>
        </details>

        {changedByOther && (
          <div className="changed" role="alert">
            編集している間に、相手がこのタスクを更新しました。
            <div>
              <button type="button" className="btn btn-small" onClick={onReload}>最新を読み込む</button>
              <button type="button" className="btn btn-small" onClick={keepMine}>自分の内容を優先する</button>
            </div>
          </div>
        )}
        <button type="submit" className="btn btn-primary btn-wide" disabled={saving || changedByOther}>
          {task ? "保存する" : "追加する"}
        </button>
      </form>
    </Modal>
  );
}
