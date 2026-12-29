import { resetDemo } from "#transport";
import { useEffect, useRef, useState } from "react";
import { Board } from "./Board.tsx";
import { Calendar } from "./Calendar.tsx";
import { dateLabel, alertsOf } from "./format.ts";
import { List } from "./List.tsx";
import { ShowView } from "./ShowView.tsx";
import { Settings } from "./Settings.tsx";
import { ChooseViewer, Logo, Setup } from "./Setup.tsx";
import { type AppContext, Context, type Show, type Store, useStore } from "./store.ts";
import { TaskDetail } from "./TaskDetail.tsx";
import { TaskForm } from "./TaskForm.tsx";

const TABS = [
  { key: "board", icon: "⚽", label: "タマ" },
  { key: "list", icon: "📋", label: "一覧" },
  { key: "calendar", icon: "📅", label: "カレンダー" },
] as const;

type Panel = { type: "task"; id: number } | { type: "edit"; id: number; loadedAt: number } | { type: "new"; dueOn?: string } | { type: "settings" };

export function App() {
  const store = useStore();
  const { state, loadError, viewer, chooseViewer, run } = store;
  const members = state?.holders.filter((h) => h.kind === "member") ?? [];
  return (
    <>
      {loadError && <p className="offline" role="alert">{loadError}</p>}
      {!state ? null : members.length === 0 ? (
        <Setup run={run} onDone={chooseViewer} />
      ) : !viewer ? (
        <ChooseViewer members={members} onChoose={chooseViewer} />
      ) : (
        <Main store={store} state={state} viewer={viewer} />
      )}
      {resetDemo && (
        <footer className="demo">
          お試し版です。入力した内容はこの端末のブラウザーにだけ保存され、ほかの人とは共有されません。
          <button type="button" onClick={resetDemo}>最初からやり直す</button>
        </footer>
      )}
      <ToastView store={store} />
    </>
  );
}

function ToastView({ store: { toast, setToast } }: { store: Store }) {
  const ref = useRef<HTMLDivElement>(null);
  // ダイアログより手前に出すため、popover を開き直して一番上に置く
  useEffect(() => {
    const el = ref.current;
    if (!el || !toast) return;
    el.showPopover();
    return () => el.hidePopover();
  }, [toast]);
  return (
    <div className="toast-area" role="status" popover="manual" ref={ref}>
      {toast && (
        <div className={`toast toast-${toast.tone}`}>
          {toast.message}
          {toast.undo && (
            <button type="button" onClick={() => { toast.undo?.(); setToast(null); }}>取り消す</button>
          )}
        </div>
      )}
    </div>
  );
}

function Main({ store, state, viewer }: { store: Store; state: AppContext["state"]; viewer: AppContext["viewer"] }) {
  const { run, setToast, chooseViewer } = store;
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("board");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [show, setShow] = useState<(Show & { no: number }) | null>(null);
  const play = (next: Show) => setShow({ ...next, no: Date.now() });
  const completing = useRef(false);
  // ダイアログを開くと後ろの「取り消す」は押せなくなるので、お知らせごと片づける
  useEffect(() => {
    if (panel) setToast((t) => (t?.undo ? null : t));
  }, [panel, setToast]);
  const close = () => setPanel(null);
  const edit = (id: number) => setPanel({ type: "edit", id, loadedAt: Date.now() });

  const members = state.holders.filter((h) => h.kind === "member");
  const partner = members.find((h) => h.id !== viewer.id) as AppContext["partner"];
  const context: AppContext = {
    state,
    viewer,
    partner,
    run,
    setToast,
    openTask: (id) => setPanel({ type: "task", id }),
    holderOf: (id) => state.holders.find((h) => h.id === id),
    categoryOf: (id) => state.categories.find((c) => c.id === id),
    ballClass: (h) => (h?.kind === "member" ? (h.id === members[0]?.id ? "ball-1" : "ball-2") : "ball-ext"),
    complete: async (id) => {
      // 繰り返しタスクは、完了した直後に次回分が同じ場所へ現れる。二度押しで次回分まで完了しないように、少しの間は受け付けない
      if (completing.current) return false;
      completing.current = true;
      const result = await run("completeTask", { id });
      setTimeout(() => {
        completing.current = false;
      }, 800);
      if (!result) return false;
      play({ type: "done", holderId: viewer.id });
      setToast({
        message: result.nextDueOn ? `完了！ 次回は${dateLabel(result.nextDueOn)}です` : "完了！",
        tone: "ok",
        undo: () => void run("reopenTask", { id }),
      });
      return true;
    },
    pass: async (task, args) => {
      const result = await run("passTask", { ...args, id: task.id, version: task.version });
      if (result) play({ type: "pass", fromId: task.holderId, toId: result.toId });
      return result !== null;
    },
    paused: panel !== null,
  };

  // 自分が動く番のお知らせの数を、タブの見出しにも出す
  const mine = state.tasks.filter(
    (t) => (t.holderId === viewer.id || t.watcherId === viewer.id) && alertsOf(t, state.today).length > 0,
  ).length;
  useEffect(() => {
    document.title = mine > 0 ? `(${mine}) タマどこ` : "タマどこ";
  }, [mine]);

  const panelTask = panel && "id" in panel ? state.tasks.find((t) => t.id === panel.id) : undefined;
  const editingDeleted = panel?.type === "edit" && !panelTask;
  useEffect(() => {
    if (!editingDeleted) return;
    setPanel(null);
    setToast({ message: "編集していたタスクは、相手が削除しました", tone: "error" });
  }, [editingDeleted, setToast]);

  return (
    <Context value={context}>
      <header className="top">
        <Logo />
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.key} type="button" aria-current={tab === t.key ? "page" : undefined} onClick={() => setTab(t.key)}><span aria-hidden="true">{t.icon}</span> {t.label}</button>
          ))}
        </nav>
        <div className="top-right">
          <label className="viewer">
            <span className="sr-only">操作する人</span>
            <select value={viewer.id} onChange={(e) => chooseViewer(Number(e.target.value))}>
              {members.map((m) => <option key={m.id} value={m.id}>{m.icon} {m.name}</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-quiet" aria-label="設定" onClick={() => setPanel({ type: "settings" })}>⚙️</button>
        </div>
      </header>
      <main className="page">
        {tab === "board" && <Board />}
        {tab === "list" && <List />}
        {tab === "calendar" && <Calendar onAdd={(dueOn) => setPanel({ type: "new", dueOn })} />}
      </main>
      <button type="button" className="fab" onClick={() => setPanel({ type: "new" })}>＋ タスク</button>

      {show && !panel && <ShowView key={show.no} show={show} onEnd={() => setShow(null)} />}
      {panel?.type === "settings" && <Settings onClose={close} />}
      {panel?.type === "new" && <TaskForm onClose={close} {...(panel.dueOn && { dueOn: panel.dueOn })} />}
      {panel?.type === "task" && panelTask && (
        <TaskDetail key={panelTask.id} task={panelTask} onClose={close} onEdit={() => edit(panelTask.id)} />
      )}
      {panel?.type === "edit" && panelTask && <TaskForm key={panel.loadedAt} task={panelTask} onClose={close} onReload={() => edit(panelTask.id)} />}
    </Context>
  );
}
