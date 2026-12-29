import { resetDemo } from "#transport";
import { useEffect, useRef, useState } from "react";
import { Board } from "./Board.tsx";
import { Calendar } from "./Calendar.tsx";
import { dateLabel, alertsOf } from "./format.ts";
import { List } from "./List.tsx";
import { Settings } from "./Settings.tsx";
import { ChooseViewer, Logo, Setup } from "./Setup.tsx";
import { type AppContext, Context, type Store, useStore } from "./store.ts";
import { TaskDetail } from "./TaskDetail.tsx";
import { TaskForm } from "./TaskForm.tsx";

const TABS = [
  { key: "board", label: "タマ" },
  { key: "list", label: "一覧" },
  { key: "calendar", label: "カレンダー" },
] as const;

type Panel = { type: "task" | "edit"; id: number } | { type: "new"; dueOn?: string } | { type: "settings" };

export function App() {
  const store = useStore();
  const { state, offline, viewer, chooseViewer, run } = store;
  const members = state?.holders.filter((h) => h.kind === "member") ?? [];
  return (
    <>
      {offline && <p className="offline" role="alert">サーバーにつながりません。つながりしだい、自動で更新します。</p>}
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
  const close = () => setPanel(null);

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
      const result = await run("completeTask", { id });
      if (!result) return;
      setToast({
        message: result.nextDueOn ? `完了！ 次回は${dateLabel(result.nextDueOn)}です` : "完了！",
        tone: "ok",
        undo: () => void run("reopenTask", { id }),
      });
    },
  };

  // 自分が動く番のお知らせの数を、タブの見出しにも出す
  const mine = state.tasks.filter(
    (t) => (t.holderId === viewer.id || t.watcherId === viewer.id) && alertsOf(t, state.today).length > 0,
  ).length;
  useEffect(() => {
    document.title = mine > 0 ? `(${mine}) タマどこ` : "タマどこ";
  }, [mine]);

  const panelTask = panel && "id" in panel ? state.tasks.find((t) => t.id === panel.id) : undefined;

  return (
    <Context value={context}>
      <header className="top">
        <Logo />
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.key} type="button" aria-current={tab === t.key ? "page" : undefined} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </nav>
        <div className="top-right">
          <label className="viewer">
            <span className="sr-only">操作する人</span>
            <select value={viewer.id} onChange={(e) => chooseViewer(Number(e.target.value))}>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-quiet" onClick={() => setPanel({ type: "settings" })}>設定</button>
        </div>
      </header>
      <main className="page">
        {tab === "board" && <Board />}
        {tab === "list" && <List />}
        {tab === "calendar" && <Calendar onAdd={(dueOn) => setPanel({ type: "new", dueOn })} />}
      </main>
      <button type="button" className="fab" onClick={() => setPanel({ type: "new" })}>＋ タスク</button>

      {panel?.type === "settings" && <Settings onClose={close} />}
      {panel?.type === "new" && <TaskForm onClose={close} {...(panel.dueOn && { dueOn: panel.dueOn })} />}
      {panel?.type === "task" && panelTask && (
        <TaskDetail key={panelTask.id} task={panelTask} onClose={close} onEdit={() => setPanel({ type: "edit", id: panelTask.id })} />
      )}
      {panel?.type === "edit" && panelTask && <TaskForm key={panelTask.id} task={panelTask} onClose={close} />}
    </Context>
  );
}
