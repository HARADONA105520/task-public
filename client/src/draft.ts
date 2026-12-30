// タスクの入力途中を、この端末に残しておく。
// ページが読み直されたり、戻る操作で閉じたりしても、書いたものが消えないようにするため。

import type { Task } from "./api.ts";
import type { RepeatDraft } from "./RepeatFields.tsx";
import type { Wait } from "./ui.tsx";

export type StepDraft = { key: number; id?: number; title: string; holderId: number | null; dueOn: string };
export type LinkDraft = { key: number; label: string; value: string };
export type FormValues = {
  title: string; note: string; categoryId: number | null;
  dueOn: string; dueTime: string; doOn: string; doTime: string; remindAt: string;
  repeat: RepeatDraft | null; wait: Wait; holderId: number | null; message: string; watcherId: number; followUpOn: string;
  steps: StepDraft[]; stepDetails: boolean; links: LinkDraft[];
};
/** task は、直している途中のタスク（新しく追加するときは null）。open は、画面を開いたまま途切れたかどうか */
export type Draft = { task: Task | null; version: number | null; values: FormValues; open: boolean };

const keyOf = (viewerId: number, editing: boolean) => `tama-doko:draft:${editing ? "edit" : "new"}:${viewerId}`;

export function readDraft(viewerId: number, editing: boolean): Draft | null {
  try {
    return JSON.parse(localStorage.getItem(keyOf(viewerId, editing)) ?? "null") as Draft | null;
  } catch {
    return null;
  }
}

/** null を渡すと消す */
export function writeDraft(viewerId: number, editing: boolean, draft: Draft | null) {
  try {
    if (draft) localStorage.setItem(keyOf(viewerId, editing), JSON.stringify(draft));
    else localStorage.removeItem(keyOf(viewerId, editing));
  } catch {
    // 保存できない環境では、残さないだけにする
  }
}
