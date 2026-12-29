import { type FormEvent, useRef, useState } from "react";
import type { RepeatUnit } from "../../shared/dates.ts";
import type { Task } from "./api.ts";
import { useApp } from "./store.ts";
import { HolderPicker, Modal } from "./ui.tsx";

type StepDraft = { key: number; id?: number; title: string };

const REPEATS: { value: string; label: string; unit: RepeatUnit; every: number }[] = [
  { value: "day-1", label: "毎日", unit: "day", every: 1 },
  { value: "week-1", label: "毎週", unit: "week", every: 1 },
  { value: "week-2", label: "2週間ごと", unit: "week", every: 2 },
  { value: "month-1", label: "毎月", unit: "month", every: 1 },
  { value: "month-3", label: "3か月ごと", unit: "month", every: 3 },
  { value: "month-6", label: "半年ごと", unit: "month", every: 6 },
  { value: "year-1", label: "毎年", unit: "year", every: 1 },
];

type Props = { task?: Task; dueOn?: string; onClose: () => void; onReload?: () => void };

export function TaskForm({ task, dueOn: initialDue, onClose, onReload }: Props) {
  const { state, viewer, run, holderOf } = useApp();
  // 開いた時点の版を覚えておき、編集中に相手が更新していたら保存時に気づけるようにする
  const [version, setVersion] = useState(task?.version);
  const [title, setTitle] = useState(task?.title ?? "");
  const [note, setNote] = useState(task?.note ?? "");
  const [categoryId, setCategoryId] = useState(task?.categoryId ?? null);
  const [dueOn, setDueOn] = useState(task?.dueOn ?? initialDue ?? "");
  const [repeat, setRepeat] = useState(task?.repeat ? `${task.repeat.unit}-${task.repeat.every}` : "");
  const [holderId, setHolderId] = useState(viewer.id);
  const [ballNote, setBallNote] = useState("");
  const [followUpOn, setFollowUpOn] = useState("");
  const [saving, setSaving] = useState(false);
  const nextKey = useRef(0);
  const draft = (title = "", id?: number): StepDraft => ({ key: nextKey.current++, title, ...(id !== undefined && { id }) });
  const [steps, setSteps] = useState<StepDraft[]>(() => (task?.steps ?? []).map((s) => draft(s.title, s.id)));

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
    const picked = REPEATS.find((r) => r.value === repeat);
    const filled = steps.filter((s) => s.title.trim());
    const fields = {
      title,
      note,
      categoryId,
      dueOn: dueOn || null,
      repeat: picked && dueOn ? { unit: picked.unit, every: picked.every } : null,
    };
    const result = task
      ? await run(
          "updateTask",
          {
            ...fields,
            id: task.id,
            version: version as number,
            steps: filled.map(({ id, title }) => (id === undefined ? { title } : { id, title })),
          },
          "保存しました",
        )
      : await run(
          "createTask",
          { ...fields, holderId, ballNote, followUpOn: (external && followUpOn) || null, steps: filled.map((s) => s.title) },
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
            <legend>最初にタマを持つ人</legend>
            <HolderPicker name="holder" holders={state.holders.filter((h) => !h.archived)} value={holderId} onChange={setHolderId} />
          </fieldset>
        )}
        {!task && holderId !== viewer.id && (
          <label className="field">
            <span>ひとこと（任意）</span>
            <input value={ballNote} onChange={(e) => setBallNote(e.target.value)} maxLength={100} placeholder={external ? "例：見積もり待ち" : "例：確認お願い"} />
          </label>
        )}
        {!task && external && (
          <label className="field">
            <span>様子を聞く日（任意）</span>
            <input type="date" value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} />
          </label>
        )}

        <div className="field-pair">
          <label className="field">
            <span>期限</span>
            <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </label>
          <label className="field">
            <span>繰り返し{!dueOn && "（期限を決めると選べます）"}</span>
            <select value={dueOn ? repeat : ""} disabled={!dueOn} onChange={(e) => setRepeat(e.target.value)}>
              <option value="">なし</option>
              {REPEATS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
        </div>

        <label className="field">
          <span>カテゴリ</span>
          <select value={categoryId ?? ""} onChange={(e) => setCategoryId(Number(e.target.value) || null)}>
            <option value="">なし</option>
            {state.categories.filter((c) => !c.archived || c.id === categoryId).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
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
                onChange={(e) => setSteps(steps.map((x) => (x.key === s.key ? { ...x, title: e.target.value } : x)))}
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
            </div>
          ))}
          <button type="button" className="btn btn-small" onClick={() => setSteps([...steps, draft()])}>＋ 手順を足す</button>
        </fieldset>

        <label className="field">
          <span>メモ</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} />
        </label>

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
