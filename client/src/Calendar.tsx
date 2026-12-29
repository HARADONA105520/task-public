import { useState } from "react";
import { addDays, addMonths, futureOccurrences, weekday } from "../../shared/dates.ts";
import { DEFAULT_TASK_ICON } from "../../shared/icons.ts";
import type { Task } from "./api.ts";
import { dateLabel } from "./format.ts";
import { useApp } from "./store.ts";
import { TaskCard } from "./ui.tsx";

type Entry = { task: Task; upcoming: boolean };

export function Calendar({ onAdd }: { onAdd: (dueOn: string) => void }) {
  const { state, holderOf, categoryOf, ballClass } = useApp();
  const [mode, setMode] = useState<"month" | "week">("month");
  const [selected, setSelected] = useState(state.today);

  const first = mode === "month" ? `${selected.slice(0, 8)}01` : selected;
  const start = addDays(first, -weekday(first));
  const last = mode === "month" ? addDays(addMonths(first, 1), -1) : addDays(start, 6);
  const days: string[] = [];
  for (let d = start; d <= last || weekday(d) !== 0; d = addDays(d, 1)) days.push(d);
  const end = days[days.length - 1] as string;

  // 過ぎた回は飛ばされるので、予告は今日からの分だけ出す
  const from = start < state.today ? state.today : start;
  const entries = new Map<string, Entry[]>();
  const add = (date: string, entry: Entry) => entries.set(date, [...(entries.get(date) ?? []), entry]);
  for (const task of state.tasks) {
    if (!task.dueOn) continue;
    add(task.dueOn, { task, upcoming: false });
    if (task.repeat && task.status !== "done") {
      for (const date of futureOccurrences(task.dueOn, task.repeat, from, end)) add(date, { task, upcoming: true });
    }
  }

  const move = (sign: 1 | -1) => setSelected(mode === "month" ? addMonths(first, sign) : addDays(selected, sign * 7));
  const [year, month] = selected.split("-").map(Number);
  const selectedEntries = entries.get(selected) ?? [];
  const upcoming = selectedEntries.filter((e) => e.upcoming);

  return (
    <>
      <div className="cal-head">
        <button type="button" className="btn btn-small" aria-label={mode === "month" ? "前の月" : "前の週"} onClick={() => move(-1)}>←</button>
        <h2 className="num">{year}年{month}月</h2>
        <button type="button" className="btn btn-small" aria-label={mode === "month" ? "次の月" : "次の週"} onClick={() => move(1)}>→</button>
        <button type="button" className="btn btn-small" onClick={() => setSelected(state.today)}>今日</button>
        <div className="seg" role="group" aria-label="表示の切り替え">
          <button type="button" aria-pressed={mode === "month"} onClick={() => setMode("month")}>月</button>
          <button type="button" aria-pressed={mode === "week"} onClick={() => setMode("week")}>週</button>
        </div>
      </div>
      <div className={`cal cal-${mode}`}>
        {[..."日月火水木金土"].map((w) => <span key={w} className="cal-weekday">{w}</span>)}
        {days.map((d) => {
          const items = entries.get(d) ?? [];
          const max = mode === "month" ? 3 : 8;
          return (
            <button
              key={d}
              type="button"
              className={`cal-day ${mode === "month" && d.slice(0, 7) !== selected.slice(0, 7) ? "cal-other" : ""} ${d === state.today ? "cal-today" : ""}`}
              aria-pressed={d === selected}
              aria-label={`${dateLabel(d)} ${items.length}件`}
              onClick={() => setSelected(d)}
            >
              <span className="cal-date num">{Number(d.slice(8))}</span>
              {items.slice(0, max).map(({ task, upcoming }) => (
                <span
                  key={task.id}
                  className={`cal-item ${ballClass(holderOf(task.holderId))} ${upcoming ? "cal-upcoming" : ""} ${task.status === "done" ? "cal-done" : ""}`}
                >
                  {categoryOf(task.categoryId)?.icon ?? DEFAULT_TASK_ICON}
                  <span>{task.title}</span>
                </span>
              ))}
              {items.length > max && <span className="cal-more num">+{items.length - max}</span>}
            </button>
          );
        })}
      </div>
      <section className="group">
        <h2>
          {dateLabel(selected)}が期限
          <button type="button" className="btn btn-small" onClick={() => onAdd(selected)}>この日で追加</button>
        </h2>
        {selectedEntries.length === 0 && <p className="empty">☀️ この日が期限のタスクはありません</p>}
        <div className="grid">
          {selectedEntries.filter((e) => !e.upcoming).map((e) => <TaskCard key={e.task.id} task={e.task} showHolder />)}
        </div>
        {upcoming.map((e) => <p key={e.task.id} className="upcoming">🔁 {e.task.title}（繰り返しの予定）</p>)}
      </section>
    </>
  );
}
