import { useState } from "react";
import { diffDays } from "../../shared/dates.ts";
import type { Task } from "./api.ts";
import { useApp } from "./store.ts";
import { TaskCard } from "./ui.tsx";

const GROUPS = ["期限切れ", "今日", "7日以内", "8日以上先", "期限なし", "完了（60日以内）"] as const;

function groupOf(task: Task, today: string): (typeof GROUPS)[number] {
  if (task.status === "done") return "完了（60日以内）";
  if (!task.dueOn) return "期限なし";
  const days = diffDays(today, task.dueOn);
  if (days < 0) return "期限切れ";
  if (days === 0) return "今日";
  return days <= 7 ? "7日以内" : "8日以上先";
}

export function List() {
  const { state, holderOf } = useApp();
  const [pickedCategory, setCategoryId] = useState<number | null>(null);
  const [holder, setHolder] = useState("all");
  const [showDone, setShowDone] = useState(false);

  const categories = state.categories.filter((c) => !c.archived);
  // 選んでいたカテゴリが隠されたら、すべての表示に戻す
  const categoryId = categories.some((c) => c.id === pickedCategory) ? pickedCategory : null;
  const tasks = state.tasks.filter(
    (t) =>
      (showDone || t.status !== "done") &&
      (categoryId === null || t.categoryId === categoryId) &&
      (holder === "all" || (holder === "external" ? holderOf(t.holderId)?.kind === "external" : t.holderId === Number(holder))),
  );

  return (
    <>
      <div className="filters">
        <div className="chips" role="group" aria-label="カテゴリ">
          <button type="button" className="chip" aria-pressed={categoryId === null} onClick={() => setCategoryId(null)}>
            すべて
          </button>
          {categories.map((c) => (
            <button key={c.id} type="button" className="chip" aria-pressed={categoryId === c.id} onClick={() => setCategoryId(c.id)}>
              <i style={{ background: c.color }} />
              {c.name}
            </button>
          ))}
        </div>
        <div className="filter-row">
          <label>
            タマ：
            <select value={holder} onChange={(e) => setHolder(e.target.value)}>
              <option value="all">全員</option>
              {state.holders.filter((h) => h.kind === "member").map((h) => (
                <option key={h.id} value={h.id}>{h.name}</option>
              ))}
              <option value="external">家族の外</option>
            </select>
          </label>
          <label>
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> 完了も見る
          </label>
        </div>
      </div>
      {tasks.length === 0 && <p className="empty">条件に合うタスクはありません</p>}
      {GROUPS.map((group) => {
        const items = tasks.filter((t) => groupOf(t, state.today) === group);
        return (
          items.length > 0 && (
            <section key={group} className="group">
              <h2>
                {group} <span className="num">{items.length}</span>
              </h2>
              <div className="grid">
                {items.map((t) => <TaskCard key={t.id} task={t} showHolder />)}
              </div>
            </section>
          )
        );
      })}
    </>
  );
}
