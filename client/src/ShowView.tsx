import { type CSSProperties, useEffect, useState } from "react";
import { DepartScene, ReceiveScene } from "./Courier.tsx";
import { type Show, useApp } from "./store.ts";

const PRAISES = ["ナイス！", "やったね！", "さすが！", "おつかれさま！", "ゴール！"];
const COLORS = ["#f2b632", "#e4572e", "#3f7be0", "#2fa37c", "#d9486e"];

/** 渡したとき・完了したときの、画面いっぱいの演出。操作のじゃまにならないように、下のボタンはそのまま押せる */
export function ShowView({ show, onEnd }: { show: Show; onEnd: () => void }) {
  const { holderOf, ballClass, courierOf } = useApp();
  const [praise] = useState(() => PRAISES[Math.floor(Math.random() * PRAISES.length)]);
  const [confetti] = useState(() =>
    Array.from({ length: 36 }, (_, i) => ({
      "--x": `${Math.random() * 100}vw`,
      "--drift": `${Math.random() * 120 - 60}px`,
      "--spin": `${Math.random() * 720 - 360}deg`,
      "--delay": `${Math.random() * 0.35}s`,
      background: COLORS[i % COLORS.length],
    }) as CSSProperties),
  );

  useEffect(() => {
    navigator.vibrate?.(show.type === "done" ? [30, 40, 60] : 30);
    const timer = setTimeout(onEnd, { done: 2000, receive: 2000, depart: 1700, pass: 1300 }[show.type]);
    return () => clearTimeout(timer);
    // 1回の演出につき1度だけ動かす（App 側で key を変えて作り直す）
  }, []);

  if (show.type === "depart" || show.type === "receive") {
    const to = holderOf(show.toId);
    const Scene = show.type === "depart" ? DepartScene : ReceiveScene;
    return (
      <div className="show" aria-hidden="true">
        <Scene
          who={courierOf(show.fromId)} ball={ballClass(to)} icon={show.icon}
          from={holderOf(show.fromId)?.icon ?? "❔"} to={to?.icon ?? "❔"} toName={to?.name ?? ""}
        />
      </div>
    );
  }
  if (show.type === "pass") {
    const from = holderOf(show.fromId);
    const to = holderOf(show.toId);
    return (
      <div className="show" aria-hidden="true">
        <div className="show-pass">
          <span className="show-face">{from?.icon ?? "❔"}</span>
          <span className="show-path">
            <span className={`show-ball ${ballClass(to)}`} />
          </span>
          <span className="show-face show-catch">{to?.icon ?? "❔"}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="show" aria-hidden="true">
      {confetti.map((style, i) => <i key={i} className="confetti" style={style} />)}
      <div className="show-done">
        <span className="show-face show-jump">{holderOf(show.holderId)?.icon}</span>
        <strong>{praise}</strong>
      </div>
    </div>
  );
}
