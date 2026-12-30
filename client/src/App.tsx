import { resetDemo } from "#transport";
import { useEffect, useRef, useState } from "react";
import { Board } from "./Board.tsx";
import { Calendar } from "./Calendar.tsx";
import { alertsOf, concerns } from "../../shared/alerts.ts";
import { dateLabel } from "./format.ts";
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

type Panel = { type: "task"; id: number } | { type: "edit"; id: number; loadedAt: number } | { type: "new"; dueOn?: string | undefined } | { type: "settings" };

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

/**
 * カードが繰り上がったりダイアログが閉じたりした直後に、二度押しの2回目が別のものに当たるのを防ぐ。
 * 同じボタンを続けて押すのは止めない（カレンダーの「次の月」など）。
 */
function useDoubleTapGuard() {
  useEffect(() => {
    let last: { target: Element; x: number; y: number; time: number } | null = null;
    const guard = (e: MouseEvent) => {
      const target = e.target as Element;
      // キーボードでの操作（detail が 0）と、ラベルから入力欄へ伝わるクリックは対象外
      if (e.detail === 0 || last?.target.closest("label")?.contains(target)) return;
      const near = last && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 20 && e.timeStamp - last.time < 500;
      if (last && near && !last.target.contains(target) && !target.contains(last.target)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      last = { target, x: e.clientX, y: e.clientY, time: e.timeStamp };
    };
    document.addEventListener("click", guard, true);
    return () => document.removeEventListener("click", guard, true);
  }, []);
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
  const { run, setToast, chooseViewer, allDone, showAllDone } = store;
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("board");
  const openTab = (key: typeof tab) => {
    setTab(key);
    scrollTo(0, 0);
  };
  const [panel, setPanel] = useState<Panel | null>(null);
  const [show, setShow] = useState<(Show & { no: number }) | null>(null);
  const play = (next: Show) => setShow({ ...next, no: Date.now() });
  const [passed, setPassed] = useState("");
  const removing = useRef(false);
  useDoubleTapGuard();
  // ダイアログを開くと後ろの「取り消す」は押せなくなるので、お知らせごと片づける。演出も、閉じたあとに出直さないように止める
  useEffect(() => {
    if (!panel) return;
    setToast((t) => (t?.undo ? null : t));
    setShow(null);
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
    ballClass: (h) => (!h ? "ball-none" : h.kind === "member" ? (h.id === members[0]?.id ? "ball-1" : "ball-2") : "ball-ext"),
    complete: async (id) => {
      const result = await run("completeTask", { id });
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
      if (!result) return false;
      play({ type: "pass", fromId: task.holderId, toId: result.toId });
      const to = state.holders.find((h) => h.id === result.toId)?.name ?? args.newExternalName;
      setPassed(result.toId === null ? "タマを未定に戻しました" : `タマを${to}に渡しました`);
      return true;
    },
    remove: async (task) => {
      removing.current = true;
      const result = await run("deleteTask", { id: task.id, version: task.version }, "削除しました");
      removing.current = false;
      if (result) close();
    },
    paused: panel !== null,
    allDone,
    showAllDone,
  };

  // 自分が動く番のお知らせの数を、タブの見出しにも出す
  const mine = state.tasks.filter((t) => concerns(t, viewer.id) && alertsOf(t, state.now).length > 0).length;
  useEffect(() => {
    document.title = mine > 0 ? `タマどこ（お知らせ${mine}件）` : "タマどこ";
  }, [mine]);

  const panelTask = panel && "id" in panel ? state.tasks.find((t) => t.id === panel.id) : undefined;
  const openTaskGone = panel !== null && "id" in panel && !panelTask;
  useEffect(() => {
    if (!openTaskGone || removing.current) return;
    setPanel(null);
    setToast({ message: "開いていたタスクは、相手が削除しました", tone: "error" });
  }, [openTaskGone, setToast]);

  return (
    <Context value={context}>
      <header className="top">
        <Logo />
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.key} type="button" aria-current={tab === t.key ? "page" : undefined} onClick={() => openTab(t.key)}><span aria-hidden="true">{t.icon}</span> {t.label}</button>
          ))}
          <button type="button" className="add" onClick={() => setPanel({ type: "new" })}><span aria-hidden="true">＋</span> 追加</button>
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

      <p className="sr-only" role="status">{passed}</p>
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
