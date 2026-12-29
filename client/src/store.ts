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
} from "./api.ts";

const POLL_MS = 10_000;
const VIEWER_KEY = "tama-doko:viewer";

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
  const [offline, setOffline] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [savedViewer, setSavedViewer] = useState(readViewer);
  const requestNo = useRef(0);

  const refresh = useCallback(async () => {
    const no = ++requestNo.current;
    try {
      const next = await callAction(null, "getState", {});
      // 遅れて届いた古い返事で、新しい表示を戻さない
      if (no === requestNo.current) {
        setState(next);
        setOffline(false);
      }
    } catch {
      if (no === requestNo.current) setOffline(true);
    }
  }, []);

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
    const timer = setTimeout(() => setToast(null), toast.undo ? 7000 : 4000);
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

  /** 操作して画面を更新する。失敗したらお知らせを出して null を返す */
  const run = useCallback(
    async <K extends ActionName>(action: K, args: ActionArgs<K>, done?: string): Promise<ActionResult<K> | null> => {
      try {
        const result = await callAction(viewerId, action, args);
        await refresh();
        if (done) setToast({ message: done, tone: "ok" });
        return result;
      } catch (error) {
        setToast({ message: error instanceof ApiError ? error.message : "うまくいきませんでした", tone: "error" });
        void refresh();
        return null;
      }
    },
    [viewerId, refresh],
  );

  return { state, offline, toast, setToast, viewer, chooseViewer, run };
}

export type Store = ReturnType<typeof useStore>;

/** 設定が済んだあとの画面で使う値。state と viewer は必ずある */
export type AppContext = {
  state: AppState;
  viewer: Holder;
  partner: Holder;
  run: Store["run"];
  setToast: Store["setToast"];
  openTask: (id: number) => void;
  holderOf: (id: number | null) => Holder | undefined;
  categoryOf: (id: number | null) => Category | undefined;
  /** 人ごとのタマの色（誰の画面で見ても同じ） */
  ballClass: (holder: Holder | undefined) => string;
  complete: (id: number) => Promise<void>;
};

export const Context = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const value = useContext(Context);
  if (!value) throw new Error("Context がありません");
  return value;
}
