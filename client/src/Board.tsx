import { useState } from "react";
import type { Holder, Task } from "./api.ts";
import { ALERTS, type AlertKey, alertsOf } from "./format.ts";
import { useApp } from "./store.ts";
import { Court } from "./Court.tsx";
import { Ball, TaskCard } from "./ui.tsx";

export function Board() {
  const { state, viewer, partner, holderOf } = useApp();
  const [filter, setFilter] = useState<AlertKey | null>(null);
  const open = state.tasks.filter((t) => t.status !== "done");
  const counts = new Map(ALERTS.map(({ key }) => [key, open.filter((t) => alertsOf(t, state.today).includes(key)).length]));
  // 絞り込み中に対象がなくなったら、全部の表示に戻す
  const active = filter && counts.get(filter) ? filter : null;
  const shown = active ? open.filter((t) => alertsOf(t, state.today).includes(active)) : open;
  const outside = shown.filter((t) => holderOf(t.holderId)?.kind === "external");

  return (
    <>
      <Court tasks={open} />
      <section className="alerts" aria-label="お知らせ">
        {ALERTS.map(({ key, icon, label }) => {
          const count = counts.get(key) ?? 0;
          return (
            <button
              key={key}
              type="button"
              className={`alert alert-${key}`}
              disabled={count === 0}
              aria-pressed={active === key}
              onClick={() => setFilter(active === key ? null : key)}
            >
              <span aria-hidden="true">{icon}</span>
              <span className="num">{count}</span>
              <span>{label}</span>
            </button>
          );
        })}
      </section>
      <div className="court">
        <Lane title={viewer.name} holder={viewer} tasks={shown.filter((t) => t.holderId === viewer.id)} empty="🎉 タマなし！ のんびりどうぞ" />
        <Lane title={partner.name} holder={partner} tasks={shown.filter((t) => t.holderId === partner.id)} empty="💤 タマなし" />
        <Lane title="家族の外" tasks={outside} empty="🌳 待ちなし" />
      </div>
    </>
  );
}

function Lane({ title, holder, tasks, empty }: { title: string; holder?: Holder; tasks: Task[]; empty: string }) {
  return (
    <section className="lane">
      <h2 className="lane-head">
        {holder ? <Ball holder={holder} size="l" /> : <span className="ball ball-l ball-ext" aria-hidden="true">🌳</span>}
        <span>{title}</span>
        <span className="lane-count num">{tasks.length}</span>
      </h2>
      {tasks.length === 0 ? (
        <p className="empty">{empty}</p>
      ) : (
        tasks.map((t) => <TaskCard key={t.id} task={t} showHolder={!holder} />)
      )}
    </section>
  );
}
