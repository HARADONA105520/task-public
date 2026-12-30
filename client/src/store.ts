import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  type ActionArgs,
  type ActionName,
  type ActionResult,
  ApiError,
  type AppState,
  callAction,
  type Category,
  type Holder,
  type Task,
} from "./api.ts";
import type { CourierName } from "./Courier.tsx";

const POLL_MS = 10_000;
const VIEWER_KEY = "tama-doko:viewer";

/** 画面いっぱいに出す演出 */
export type Show =
  | { type: "pass"; fromId: number | null; toId: number | null }
  | { type: "depart"; fromId: number; toId: number; icon: string }
  | { type: "receive"; fromId: number; toId: number; icon: string }
  | { type: "done"; holderId: number };

export type Toast = { message: string; tone: "ok" | "error"; undo?: () => void };

function readViewer(): number | null {
  try {
    return Number(localStorage.getItem(VIEWER_KEY)) || null;
  } catch {
    return null;
  }
}

export function useStore() {
  const [state, setState] = useState<AppState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [savedViewer, setSavedViewer] = useState(readViewer);
  const [allDone, setAllDone] = useState(false);
  const requestNo = useRef(0);
  const inFlight = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    const no = ++requestNo.current;
    try {
      const next = await callAction(savedViewer, "getState", { allDone });
      // 遅れて届いた古い返事で、新しい表示を戻さない
      if (no === requestNo.current) {
        setState(next);
        setLoadError(null);
      }
    } catch (error) {
      if (no === requestNo.current) setLoadError(error instanceof ApiError ? error.message : "読み込めませんでした");
    }
  }, [savedViewer, allDone]);

  useEffect(() => {
    void refresh();
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo || toast.tone === "error" ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const chooseViewer = useCallback((id: number) => {
    setSavedViewer(id);
    try {
      localStorage.setItem(VIEWER_KEY, String(id));
    } catch {
      // 保存できない環境では、開くたびに選んでもらう
    }
  }, []);

  const viewer = state?.holders.find((h) => h.kind === "member" && h.id === savedViewer) ?? null;
  const viewerId = viewer?.id ?? null;

  /** 操作して画面を更新する。失敗したらお知らせを出して null を返す。同じ操作の二度押しは無視する */
  const run = useCallback(
    async <K extends ActionName>(action: K, args: ActionArgs<K>, done?: string): Promise<ActionResult<K> | null> => {
      const key = JSON.stringify([action, args]);
      if (inFlight.current.has(key)) return null;
      inFlight.current.add(key);
      try {
        const result = await callAction(viewerId, action, args);
        await refresh();
        if (done) setToast({ message: done, tone: "ok" });
        return result;
      } catch (error) {
        setToast({ message: error instanceof ApiError ? error.message : "うまくいきませんでした", tone: "error" });
        await refresh();
        return null;
      } finally {
        inFlight.current.delete(key);
      }
    },
    [viewerId, refresh],
  );

  return { state, loadError, toast, setToast, viewer, chooseViewer, run, allDone, showAllDone: () => setAllDone(true) };
}

export type Store = ReturnType<typeof useStore>;

/** 設定が済んだあとの画面で使う値。state と viewer は必ずある */
export type AppContext = {
  state: AppState;
  viewer: Holder;
  partner: Holder;
  run: Store["run"];
  toast: Store["toast"];
  setToast: Store["setToast"];
  openTask: (id: number) => void;
  holderOf: (id: number | null) => Holder | undefined;
  categoryOf: (id: number | null) => Category | undefined;
  /** 人ごとのタマの色（誰の画面で見ても同じ） */
  ballClass: (holder: Holder | undefined) => string;
  /** 完了にする。うまくいったら true */
  complete: (task: Task) => Promise<boolean>;
  /** タマを渡す。うまくいったら true */
  pass: (task: Task, args: Omit<ActionArgs<"passTask">, "id" | "version">) => Promise<boolean>;
  /** 届いたタマを受け取る */
  receive: (task: Task) => Promise<boolean>;
  /** その人が渡すタマを運ぶ忍び */
  courierOf: (fromId: number | null) => CourierName;
  remove: (task: Task) => Promise<void>;
  /** 60日より前に完了したタスクも読み込んでいるか */
  allDone: boolean;
  showAllDone: () => void;
  /** ダイアログが開いている間は、後ろの動きを止めておく */
  paused: boolean;
};

export const Context = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const value = useContext(Context);
  if (!value) throw new Error("Context がありません");
  return value;
}
