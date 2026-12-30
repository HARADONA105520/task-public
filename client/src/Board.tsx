import { useState } from "react";
import { type AlertKey, alertsOf, concerns } from "../../shared/alerts.ts";
import type { Holder, Task } from "./api.ts";
import { DEFAULT_TASK_ICON } from "../../shared/icons.ts";
import { Courier, COURIER_LABELS } from "./Courier.tsx";
import { Court } from "./Court.tsx";
import { ALERTS, dateTimeLabel } from "./format.ts";
import { useApp } from "./store.ts";
import { Ball, TaskCard } from "./ui.tsx";

export function Board() {
  const { state, viewer, partner, holderOf } = useApp();
  const [filter, setFilter] = useState<AlertKey | null>(null);
  const open = state.tasks.filter((t) => t.status !== "done");
  const alerts = new Map(open.filter((t) => concerns(t, viewer.id)).map((t) => [t.id, alertsOf(t, state.now)]));
  const count = (key: AlertKey) => [...alerts.values()].filter((keys) => keys.includes(key)).length;
  const total = [...alerts.values()].filter((keys) => keys.length > 0).length;
  // 絞り込み中に対象がなくなったら、全部の表示に戻す
  const active = filter && count(filter) ? filter : null;
  const shown = active ? open.filter((t) => alerts.get(t.id)?.includes(active)) : open;

  return (
    <>
      <Arrived tasks={open.filter((t) => t.deliveringFrom !== null && t.holderId === viewer.id)} />
      <News />
      <Court tasks={open} />
      <section className="alert-area">
        <h2>{viewer.icon} あなたが気にかけるもの <span className="num">{total}件</span></h2>
        <div className="alerts">
          {ALERTS.map(({ key, icon, label }) => (
            <button
              key={key}
              type="button"
              className={`alert alert-${key}`}
              disabled={count(key) === 0}
              aria-pressed={active === key}
              onClick={() => setFilter(active === key ? null : key)}
            >
              <span aria-hidden="true">{icon}</span>
              <span className="num">{count(key)}</span>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>
      <div className="court">
        <Lane title={viewer.name} holder={viewer} tasks={shown.filter((t) => t.holderId === viewer.id)} empty="🎉 タマなし！ のんびりどうぞ" />
        <Lane title="どちらでも（未定）" icon="❔" tasks={shown.filter((t) => t.holderId === null)} empty="✨ 未定のタマはありません" />
        <Lane title={partner.name} holder={partner} tasks={shown.filter((t) => t.holderId === partner.id)} empty="💤 タマなし" />
        <Lane title="家族の外" icon="🌳" showHolder tasks={shown.filter((t) => holderOf(t.holderId)?.kind === "external")} empty="🌳 待ちなし" />
      </div>
    </>
  );
}

/** 自分に届いて、まだ受け取っていないタマ */
function Arrived({ tasks }: { tasks: Task[] }) {
  const { openTask, receive, courierOf, ballClass, holderOf, categoryOf } = useApp();
  const first = tasks[0];
  if (!first) return null;
  return (
    <section className="arrived" aria-label="届いたタマ" data-home>
      <h2 tabIndex={-1}>📦 {COURIER_LABELS[courierOf(first.deliveringFrom)]}がタマを届けに来ました</h2>
      <ul>
        {tasks.map((t) => (
          <li key={t.id}>
            <Courier who={courierOf(t.deliveringFrom)} pose="wait" ball={ballClass(holderOf(t.holderId))} icon={categoryOf(t.categoryId)?.icon ?? DEFAULT_TASK_ICON} />
            <button type="button" className="arrived-body" onClick={() => openTask(t.id)}>
              <strong>{t.title}</strong>
              {t.lastNote && <span className="bubble">{holderOf(t.lastNote.by)?.icon} {t.lastNote.message}</span>}
            </button>
            <button type="button" className="btn btn-small btn-primary" aria-label={`${t.title}を受け取る`} onClick={() => receive(t)}>受け取る</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const NEWS_MAX = 5;

/** 前に見たあとに、相手がしたこと */
function News() {
  const { state, viewer, run, openTask } = useApp();
  const [all, setAll] = useState(false);
  const latest = state.news[0];
  if (!latest) return null;
  // 自分が動く番のものが、ほかの知らせに埋もれないようにする
  // 届いたばかりのタマは、上の「届いたタマ」に出ている
  const arrived = new Set(state.tasks.filter((t) => t.deliveringFrom !== null && t.holderId === viewer.id).map((t) => t.id));
  const items = state.news.filter((n) => !(n.toMe && arrived.has(n.taskId)));
  if (items.length === 0) return null;
  const news = [...items.filter((n) => n.toMe), ...items.filter((n) => !n.toMe)];
  return (
    <section className="news" aria-label="新着">
      <h2>
        📬 新着 <span className="num">{news.length}</span>
        <button type="button" className="btn btn-small" onClick={() => run("markSeen", { eventId: latest.id })}>見ました</button>
      </h2>
      <ul>
        {(all ? news : news.slice(0, NEWS_MAX)).map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => openTask(n.taskId)}>
              <span aria-hidden="true">{n.icon}</span>
              <span>
                {n.text}
                {n.message && <span className="news-message">「{n.message}」</span>}
                <time className="num">{dateTimeLabel(n.at)}</time>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!all && news.length > NEWS_MAX && (
        <button type="button" className="btn btn-quiet btn-small" onClick={() => setAll(true)}>ほか{news.length - NEWS_MAX}件も見る</button>
      )}
    </section>
  );
}

type LaneProps = { title: string; holder?: Holder; icon?: string; showHolder?: boolean; tasks: Task[]; empty: string };

function Lane({ title, holder, icon, showHolder = false, tasks, empty }: LaneProps) {
  return (
    <section className="lane" data-home>
      <h2 className="lane-head" tabIndex={-1}>
        {holder ? <Ball holder={holder} size="l" /> : <span className={`ball ball-l ${showHolder ? "ball-ext" : "ball-none"}`} aria-hidden="true">{icon}</span>}
        <span>{title}</span>
        <span className="lane-count num">{tasks.length}</span>
      </h2>
      {tasks.length === 0 ? <p className="empty">{empty}</p> : tasks.map((t) => <TaskCard key={t.id} task={t} showHolder={showHolder} />)}
    </section>
  );
}
