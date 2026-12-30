import { useState } from "react";
import { diffDays } from "../../shared/dates.ts";
import type { Task } from "./api.ts";
import { useApp } from "./store.ts";
import { TaskCard } from "./ui.tsx";

const GROUPS = ["期限切れ", "今日", "7日以内", "8日以上先", "期限なし", "完了"] as const;

function groupOf(task: Task, today: string): (typeof GROUPS)[number] {
  if (task.status === "done") return "完了";
  if (!task.dueOn) return "期限なし";
  const days = diffDays(today, task.dueOn);
  if (days < 0) return "期限切れ";
  if (days === 0) return "今日";
  return days <= 7 ? "7日以内" : "8日以上先";
}

const SORTS: { key: string; label: string; compare: (a: Task, b: Task) => number }[] = [
  { key: "do", label: "やる日", compare: (a, b) => (a.doOn ?? "9999").localeCompare(b.doOn ?? "9999") },
  { key: "moved", label: "最近動いた順", compare: (a, b) => b.lastEventId - a.lastEventId },
  { key: "stuck", label: "長く止まっている順", compare: (a, b) => a.ballSince - b.ballSince },
  { key: "created", label: "追加が新しい順", compare: (a, b) => b.createdAt - a.createdAt },
];

/** 全角と半角、大文字と小文字、ひらがなとカタカナの違いを気にせず探せるようにする */
const normalize = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

export function List() {
  const { state, holderOf, categoryOf, allDone, showAllDone } = useApp();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("due");
  const [pickedCategory, setCategoryId] = useState<number | null>(null);
  const [holder, setHolder] = useState("all");
  const [showDone, setShowDone] = useState(false);

  const categories = state.categories.filter((c) => !c.archived);
  // 選んでいたカテゴリが隠されたら、すべての表示に戻す
  const categoryId = categories.some((c) => c.id === pickedCategory) ? pickedCategory : null;
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const matches = (t: Task) => {
    if (words.length === 0) return true;
    const text = normalize(
      [
        t.title, t.note, t.waitFor, t.lastNote?.message, holderOf(t.holderId)?.name, categoryOf(t.categoryId)?.name,
        ...t.steps.map((s) => s.title), ...t.links.flatMap((l) => [l.label, l.value]),
      ].join("\n"),
    );
    return words.every((w) => text.includes(w));
  };
  const holderMatches = (t: Task) => {
    if (holder === "all") return true;
    if (holder === "none") return t.holderId === null;
    if (holder === "external") return t.watcherId !== null || holderOf(t.holderId)?.kind === "external";
    return t.holderId === Number(holder);
  };
  const tasks = state.tasks.filter(
    (t) => (showDone || t.status !== "done") && (categoryId === null || t.categoryId === categoryId) && holderMatches(t) && matches(t),
  );
  const picked = SORTS.find((s) => s.key === sort);
  const open = tasks.filter((t) => t.status !== "done");
  const done = tasks.filter((t) => t.status === "done").sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const groups: [string, Task[]][] = picked
    ? [[picked.label, open.sort(picked.compare)], ["完了", done]]
    : GROUPS.map((g) => [g, g === "完了" ? done : open.filter((t) => groupOf(t, state.today) === g)]);

  return (
    <>
      <div className="filters">
        <input className="search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="🔍 名前・メモ・手順・ひとことから探す" aria-label="タスクを探す" />
        <div className="chips" role="group" aria-label="カテゴリ">
          <button type="button" className="chip" aria-pressed={categoryId === null} onClick={() => setCategoryId(null)}>
            すべて
          </button>
          {categories.map((c) => (
            <button key={c.id} type="button" className="chip" aria-pressed={categoryId === c.id} onClick={() => setCategoryId(c.id)}>
              {c.icon} {c.name}
            </button>
          ))}
        </div>
        <div className="filter-row">
          <label>
            タマ：
            <select value={holder} onChange={(e) => setHolder(e.target.value)}>
              <option value="all">全員</option>
              {state.holders.filter((h) => h.kind === "member").map((h) => (
                <option key={h.id} value={h.id}>{h.icon} {h.name}</option>
              ))}
              <option value="none">❔ 未定</option>
              <option value="external">🌳 家族の外</option>
            </select>
          </label>
          <label>
            並び：
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="due">期限</option>
              {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> 完了も見る
          </label>
        </div>
      </div>
      {tasks.length === 0 && <p className="empty">🔍 条件に合うタスクはありません</p>}
      {groups.map(
        ([group, items]) =>
          items.length > 0 && (
            <section key={group} className="group" data-home>
              <h2 tabIndex={-1}>
                {group} <span className="num">{items.length}</span>
              </h2>
              <div className="grid">
                {items.map((t) => <TaskCard key={t.id} task={t} showHolder />)}
              </div>
            </section>
          ),
      )}
      {showDone && !allDone && (
        <button type="button" className="btn btn-wide" onClick={showAllDone}>60日より前に完了したものも見る</button>
      )}
    </>
  );
}
