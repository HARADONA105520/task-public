import { useState } from "react";
import { addDays, addMonths, futureOccurrences, weekday } from "../../shared/dates.ts";
import { DEFAULT_TASK_ICON } from "../../shared/icons.ts";
import type { Task } from "./api.ts";
import { dateLabel } from "./format.ts";
import { useApp } from "./store.ts";
import { TaskCard } from "./ui.tsx";

const KINDS = {
  due: { icon: "🏁", label: "期限" },
  do: { icon: "👟", label: "やる日" },
  follow: { icon: "👂", label: "様子を聞く日" },
  step: { icon: "👉", label: "手順の期限" },
  upcoming: { icon: "🔁", label: "繰り返しの予定" },
} as const;
type Entry = { key: string; task: Task; kind: keyof typeof KINDS; note?: string };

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
    const entry = (kind: Entry["kind"], note?: string, no = 0): Entry => ({ key: `${task.id}-${kind}-${no}`, task, kind, ...(note && { note }) });
    if (task.dueOn) add(task.dueOn, entry("due"));
    if (task.status === "done") continue;
    if (task.doOn && task.doOn !== task.dueOn) add(task.doOn, entry("do"));
    if (task.followUpOn) add(task.followUpOn, entry("follow", holderOf(task.watcherId)?.name));
    for (const s of task.steps) if (s.dueOn && !s.done) add(s.dueOn, entry("step", s.title, s.id));
    if (task.dueOn && task.repeat) for (const date of futureOccurrences(task.dueOn, task.repeat, from, end)) add(date, entry("upcoming"));
  }

  const move = (sign: 1 | -1) => setSelected(mode === "month" ? addMonths(first, sign) : addDays(selected, sign * 7));
  const [year, month] = selected.split("-").map(Number);
  const selectedEntries = entries.get(selected) ?? [];
  const upcoming = selectedEntries.filter((e) => e.kind === "upcoming");
  const current = selectedEntries.filter((e) => e.kind !== "upcoming");
  const currentTasks = [...new Set(current.map((e) => e.task))];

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
              aria-label={`${dateLabel(d)} ${items.length}件${d === selected ? "。もう一度押すと、この日が期限のタスクを追加" : ""}`}
              onClick={() => (d === selected ? onAdd(d) : setSelected(d))}
            >
              <span className="cal-date num">{Number(d.slice(8))}</span>
              {d === selected && <span className="cal-add" aria-hidden="true">＋</span>}
              {items.slice(0, max).map(({ key, task, kind }) => (
                <span
                  key={key}
                  className={`cal-item ${ballClass(holderOf(kind === "follow" ? task.watcherId : task.holderId))} ${kind === "upcoming" ? "cal-upcoming" : ""} ${task.status === "done" ? "cal-done" : ""}`}
                >
                  {kind === "due" || kind === "upcoming" ? (categoryOf(task.categoryId)?.icon ?? DEFAULT_TASK_ICON) : KINDS[kind].icon}
                  <span>{task.title}</span>
                </span>
              ))}
              {items.length > max && <span className="cal-more num">+{items.length - max}</span>}
            </button>
          );
        })}
      </div>
      <p className="hint">👟 やる日　👂 様子を聞く日　👉 手順の期限　ほかの絵は期限（カテゴリ）。日付を2回押すと追加できます</p>
      <section className="group">
        <h2>
          {dateLabel(selected)}
          <button type="button" className="btn btn-small" onClick={() => onAdd(selected)}>＋ この日で追加</button>
        </h2>
        {selectedEntries.length === 0 && <p className="empty">☀️ この日の予定はありません</p>}
        <div className="grid">
          {currentTasks.map((task) => (
            <div key={task.id}>
              <p className="day-kinds">
                {current.filter((e) => e.task === task).map((e) => (
                  <span key={e.key}>{KINDS[e.kind].icon} {KINDS[e.kind].label}{e.note && `：${e.note}`}</span>
                ))}
              </p>
              <TaskCard task={task} showHolder />
            </div>
          ))}
        </div>
        {upcoming.map((e) => <p key={e.key} className="upcoming">🔁 {e.task.title}（繰り返しの予定）</p>)}
      </section>
    </>
  );
}
