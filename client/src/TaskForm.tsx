import { type FormEvent, useEffect, useRef, useState } from "react";
import { addDays } from "../../shared/dates.ts";
import type { Task } from "./api.ts";
import { type FormValues, type LinkDraft, readDraft, type StepDraft, writeDraft } from "./draft.ts";
import { fromDraft, RepeatFields, toDraft } from "./RepeatFields.tsx";
import { useApp } from "./store.ts";
import { DateTimeField, HolderPicker, Modal, type Wait, WaitFields, WatchFields } from "./ui.tsx";

type Props = {
  task?: Task;
  dueOn?: string;
  /** 直している間に、相手が消したか、前の回の完了を取り消して、なくなった */
  gone?: boolean;
  onClose: () => void;
  onReload?: () => void;
};

export function TaskForm({ task, dueOn: initialDue, gone = false, onClose, onReload }: Props) {
  const { state, viewer, run, setToast, holderOf } = useApp();
  const nextKey = useRef(0);
  const draft = (): StepDraft => ({ key: nextKey.current++, title: "", holderId: null, dueOn: "" });
  // 何も書いていない状態。ここから変わったときだけ、入力の途中として残す
  const [blank] = useState<FormValues>(() => ({
    title: task?.title ?? "",
    note: task?.note ?? "",
    categoryId: task?.categoryId ?? null,
    dueOn: task?.dueOn ?? initialDue ?? "",
    dueTime: task?.dueTime ?? "",
    doOn: task?.doOn ?? "",
    doTime: task?.doTime ?? "",
    remindAt: task?.remindAt ?? "",
    repeat: toDraft(task?.repeat ?? null),
    wait: { waitKind: task?.waitKind ?? null, waitFor: task?.waitFor ?? "" },
    holderId: null,
    message: "",
    watcherId: viewer.id,
    followUpOn: addDays(state.today, 3),
    steps: (task?.steps ?? []).map((s) => ({ ...draft(), id: s.id, title: s.title, holderId: s.holderId, dueOn: s.dueOn ?? "" })),
    stepDetails: (task?.steps ?? []).some((s) => s.holderId !== null || s.dueOn !== null),
    links: (task?.links ?? []).map((l) => ({ ...l, key: nextKey.current++ })),
  }));
  const [resumed, setResumed] = useState(() => {
    const saved = readDraft(viewer.id, task !== undefined);
    if (!saved || saved.task?.id !== task?.id) return null;
    nextKey.current = 1 + Math.max(nextKey.current, ...[...saved.values.steps, ...saved.values.links].map((x) => x.key));
    return saved;
  });
  const first = resumed ? { ...resumed.values, ...(initialDue && { dueOn: initialDue }) } : blank;
  // 開いた時点の版を覚えておき、編集中に相手が更新していたら保存時に気づけるようにする
  const [version, setVersion] = useState(resumed?.version ?? task?.version);
  const [title, setTitle] = useState(first.title);
  const [note, setNote] = useState(first.note);
  const [categoryId, setCategoryId] = useState(first.categoryId);
  const [dueOn, setDueOn] = useState(first.dueOn);
  const [dueTime, setDueTime] = useState(first.dueTime);
  const [doOn, setDoOn] = useState(first.doOn);
  const [doTime, setDoTime] = useState(first.doTime);
  const [remindAt, setRemindAt] = useState(first.remindAt);
  const [repeat, setRepeat] = useState(first.repeat);
  const [wait, setWait] = useState<Wait>(first.wait);
  const [holderId, setHolderId] = useState(first.holderId);
  const [message, setMessage] = useState(first.message);
  const [watcherId, setWatcherId] = useState(first.watcherId);
  const [followUpOn, setFollowUpOn] = useState(first.followUpOn);
  const [saving, setSaving] = useState(false);
  const [steps, setSteps] = useState(first.steps);
  const [stepDetails, setStepDetails] = useState(first.stepDetails);
  const changeStep = (key: number, part: Partial<StepDraft>) => setSteps(steps.map((x) => (x.key === key ? { ...x, ...part } : x)));
  const [links, setLinks] = useState(first.links);
  const changeLink = (key: number, part: Partial<LinkDraft>) => setLinks(links.map((x) => (x.key === key ? { ...x, ...part } : x)));
  const [openMore] = useState(remindAt !== "" || wait.waitKind !== null || wait.waitFor !== "" || links.length > 0);

  const values: FormValues = {
    title, note, categoryId, dueOn, dueTime, doOn, doTime, remindAt, repeat, wait, holderId, message, watcherId, followUpOn, steps, stepDetails, links,
  };
  const text = JSON.stringify(values);
  const dirty = text !== JSON.stringify(blank);
  const finished = useRef(false);
  const keep = (open: boolean) => {
    if (finished.current) return;
    // 別のタスクの書きかけは、こちらを書き始めるまで消さない
    if (dirty) writeDraft(viewer.id, task !== undefined, { task: task ?? null, version: version ?? null, values, open });
    else if (readDraft(viewer.id, task !== undefined)?.task?.id === task?.id) writeDraft(viewer.id, task !== undefined, null);
  };
  useEffect(() => keep(true), [text, version]);
  /** 保存した・いらなくなった。書きかけを消す */
  const forget = () => {
    finished.current = true;
    writeDraft(viewer.id, task !== undefined, null);
  };

  function leave() {
    keep(false);
    if (dirty) setToast({ message: "書きかけを残しました。もう一度開くと、続きから書けます", tone: "ok" });
    onClose();
  }

  /** 残っていた書きかけを捨てて、何も書いていない状態に戻す */
  function restart() {
    setResumed(null);
    setVersion(task?.version);
    setTitle(blank.title); setNote(blank.note); setCategoryId(blank.categoryId);
    setDueOn(blank.dueOn); setDueTime(blank.dueTime); setDoOn(blank.doOn); setDoTime(blank.doTime);
    setRemindAt(blank.remindAt); setRepeat(blank.repeat); setWait(blank.wait);
    setHolderId(blank.holderId); setMessage(blank.message); setWatcherId(blank.watcherId); setFollowUpOn(blank.followUpOn);
    setSteps(blank.steps); setStepDetails(blank.stepDetails); setLinks(blank.links);
  }

  const changedByOther = task !== undefined && !gone && !saving && task.version !== version;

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
    const result = task && !gone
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
          // なくなったタスクを追加し直すときは、持っていた人を引き継ぐ
          { ...fields, holderId: task ? task.holderId : holderId, message, watcherId, followUpOn: (external && followUpOn) || null, steps: filled },
          "タスクを追加しました",
        );
    setSaving(false);
    if (!result) return;
    forget();
    onClose();
  }

  return (
    <Modal title={task ? "タスクを直す" : "タスクを追加"} onClose={leave}>
      <form
        className="form"
        onSubmit={submit}
        onKeyDown={(e) => {
          // スマホの「確定」や変換の Enter で、書いている途中に保存されて閉じるのを防ぐ
          if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
      >
        {resumed && (
          <p className="resumed">
            ✍️ 書きかけの続きです
            <button type="button" className="btn btn-small" onClick={restart}>書きかけを消す</button>
          </p>
        )}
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
        <RepeatFields due={dueOn} value={repeat} onChange={setRepeat} before={task} />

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

        {gone && (
          <p className="changed" role="alert">
            編集している間に、相手がこのタスクを削除したか、前の回の完了を取り消したため、なくなりました。書いた内容は、新しいタスクとして追加できます。
          </p>
        )}
        {changedByOther && task.status === "done" && (
          <p className="changed" role="alert">
            編集している間に、相手がこのタスクを完了しました。直すときは、いったん閉じて、完了を取り消してください。
            {task.repeat && "次の回があれば、そちらを直すこともできます。"}
          </p>
        )}
        {changedByOther && task.status !== "done" && (
          <div className="changed" role="alert">
            編集している間に、相手がこのタスクを更新しました。
            <div>
              <button type="button" className="btn btn-small" onClick={() => { forget(); onReload?.(); }}>最新を読み込む</button>
              <button type="button" className="btn btn-small" onClick={keepMine}>自分の内容を優先する</button>
            </div>
          </div>
        )}
        <button type="submit" className="btn btn-primary btn-wide" disabled={saving || changedByOther}>
          {gone ? "新しいタスクとして追加する" : task ? "保存する" : "追加する"}
        </button>
      </form>
    </Modal>
  );
}
