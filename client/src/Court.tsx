import { type RefObject, useLayoutEffect, useRef } from "react";
import { addDays, todayInTokyo, weekday } from "../../shared/dates.ts";
import type { Holder, Task } from "./api.ts";
import { DEFAULT_TASK_ICON } from "../../shared/icons.ts";
import { Courier } from "./Courier.tsx";
import { alertsOf } from "../../shared/alerts.ts";
import { dueInfo } from "./format.ts";
import { useApp } from "./store.ts";
import { TaskBall } from "./ui.tsx";

const BUSY = 6;

/** 誰がどのタマを持っているかを、絵で見せる場所。タマを押すと詳細が開く */
export function Court({ tasks }: { tasks: Task[] }) {
  const { state, viewer, partner, holderOf, openTask, ballClass, categoryOf, courierOf, paused } = useApp();
  const ref = useRef<HTMLElement>(null);
  useFlyingBalls(ref, paused);

  const balls = (items: Task[], showOwner = false) => (
    <span className="balls">
      {items.map((t) => {
        const alerts = alertsOf(t, state.now);
        const due = t.dueOn ? `、${dueInfo(t.dueOn, t.dueTime, state.now).label}` : "";
        return (
          <button
            key={t.id}
            type="button"
            className={`court-ball ${alerts.includes("over") ? "is-over" : alerts.length > 0 ? "is-soon" : ""}`}
            data-ball={t.id}
            title={showOwner ? `${t.title}（${holderOf(t.holderId)?.name}）` : t.title}
            aria-label={`${t.title}、${holderOf(t.holderId)?.name ?? "未定"}${t.deliveringFrom === null ? "" : "へ配達中"}${due}`}
            onClick={() => openTask(t.id)}
          >
            {t.deliveringFrom === null ? (
              <TaskBall task={t} />
            ) : (
              // 自分は左、相手は右にいるので、届け先のほうを向かせる
              <Courier
                who={courierOf(t.deliveringFrom)} pose="run" left={t.holderId === viewer.id}
                ball={ballClass(holderOf(t.holderId))} icon={categoryOf(t.categoryId)?.icon ?? DEFAULT_TASK_ICON}
              />
            )}
            {showOwner && <span className="court-owner" aria-hidden="true">{holderOf(t.holderId)?.icon}</span>}
          </button>
        );
      })}
    </span>
  );
  const player = (holder: Holder) => {
    const items = tasks.filter((t) => t.holderId === holder.id && t.deliveringFrom === null);
    const mood = items.length === 0 ? "💤" : items.length >= BUSY ? "💦" : null;
    return (
      <div className="player">
        <span className={`face ${ballClass(holder)}`} aria-hidden="true">
          {holder.icon}
          {mood && <i>{mood}</i>}
        </span>
        <span className="player-name">{holder.name}</span>
        {balls(items)}
      </div>
    );
  };

  const delivering = tasks.filter((t) => t.deliveringFrom !== null);

  // 今週（日曜から）完了したタマをためるビン
  const weekStart = addDays(state.today, -weekday(state.today));
  const done = state.tasks
    .filter((t) => t.doneAt !== null && todayInTokyo(new Date(t.doneAt)) >= weekStart)
    .sort((a, b) => (a.doneAt as number) - (b.doneAt as number));

  return (
    <section className="court-scene" ref={ref} aria-label="いまタマがある場所">
      <div className="pitch">
        {player(viewer)}
        {player(partner)}
        {delivering.length > 0 && (
          <div className="road">
            <span className="player-name">📦 配達中</span>
            {balls(delivering)}
          </div>
        )}
        <div className="pitch-free">
          <span className="player-name">❔ どちらでも</span>
          {balls(tasks.filter((t) => t.holderId === null))}
        </div>
      </div>
      <div className="pitch-out">
        <span className="player-name">🌳 家族の外</span>
        {balls(tasks.filter((t) => holderOf(t.holderId)?.kind === "external"), true)}
      </div>
      <div className="jar" role="img" aria-label={`今週2人で完了したタスクは${done.length}個`}>
        <span className="jar-glass">
          {done.slice(-24).map((t) => (
            <span key={t.id} data-ball={t.id} title={t.title}>
              <TaskBall task={t} holder={holderOf(t.doneBy)} small />
            </span>
          ))}
        </span>
        <span className="jar-label">
          今週 <strong className="num">{done.length}</strong> こ<span className="jar-stars">{"⭐".repeat(Math.floor(done.length / 5))}</span>
        </span>
      </div>
    </section>
  );
}

/**
 * 前に見たときと場所が変わったタマを、弧を描いて飛ばす。
 * 相手が渡したときや、完了してビンに入るときも、同じ仕組みで動く。
 */
function useFlyingBalls(ref: RefObject<HTMLElement | null>, paused: boolean) {
  const previous = useRef<Map<string, { x: number; y: number }> | null>(null);
  useLayoutEffect(() => {
    const scene = ref.current;
    if (!scene || paused) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const now = new Map<string, { x: number; y: number }>();
    for (const el of scene.querySelectorAll<HTMLElement>("[data-ball]")) {
      // offset は動きの途中でも本来の位置を返すので、飛んでいる最中に描き直されても、動きを止めずに測れる
      const at = { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 };
      const id = el.dataset.ball as string;
      now.set(id, at);
      if (!previous.current || still) continue;
      const old = previous.current.get(id);
      const pop: Keyframe[] = [{ transform: "scale(0)" }, { transform: "scale(1.25)", offset: 0.7 }, { transform: "none" }];
      if (!old) {
        el.animate(pop, { id: "fly", duration: 350, easing: "ease-out" });
        continue;
      }
      const dx = old.x - at.x;
      const dy = old.y - at.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 4) continue;
      for (const a of el.getAnimations()) if (a.id === "fly") a.cancel();
      // 隣にずれるだけなら滑らせ、別の人へ渡ったときだけ高く飛ばす
      const height = distance > 90 ? 70 : 0;
      el.animate(
        [
          { transform: `translate(${dx}px, ${dy}px)`, zIndex: 5 },
          { transform: `translate(${dx / 2}px, ${dy / 2 - height}px) scale(${height ? 1.35 : 1})`, zIndex: 5 },
          { transform: "none", zIndex: 5 },
        ],
        { id: "fly", duration: height ? 800 : 300, easing: "ease-in-out" },
      );
    }
    previous.current = now;
  });
}
