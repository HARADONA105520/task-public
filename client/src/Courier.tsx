import "./delivery.css";

/** タマを届ける忍び。渡す人ごとに決まっていて、1人目の家族はミュズ丸、2人目はくのまるが運ぶ */
export type CourierName = "myuzumaru" | "kunomaru";
export const COURIER_LABELS: Record<CourierName, string> = { myuzumaru: "ミュズ丸", kunomaru: "くのまる" };

type Props = {
  who: CourierName;
  /** run：走る / wait：届け先で待つ / hand：渡して、おじぎして、煙で消える */
  pose: "run" | "wait" | "hand";
  /** 運んでいるタマの色（ball-1 など）と絵 */
  ball: string;
  icon: string;
  /** 左へ向かうとき */
  left?: boolean;
};

/**
 * 仮の絵。正式な絵ができたら、この中身だけを差し替える。
 * 動きは delivery.css が c- で始まる名前の部品に付けているので、同じ名前の部品に分けてあれば、そのまま動く。
 */
export function Courier({ who, pose, ball, icon, left = false }: Props) {
  return (
    <svg className={`courier courier-${who} courier-${pose} ${left ? "courier-left" : ""}`} viewBox="0 0 100 112" aria-hidden="true">
      <ellipse className="c-shadow" cx="50" cy="106" rx="24" ry="4" />
      <g className="c-all">
        <path className="c-scarf" d="M30 74 Q12 66 0 76 Q10 78 10 86 Q20 80 32 84 Z" />
        {who === "kunomaru" && <path className="c-hair" d="M24 40 Q2 34 6 58 Q12 50 24 54 Z" />}
        <path className="c-leg c-leg-back" d="M42 84 V98 H50" />
        <path className="c-leg c-leg-front" d="M58 84 V98 H66" />
        <circle className="c-body" cx="50" cy="58" r="31" />
        <rect className="c-face" x="35" y="47" width="44" height="21" rx="10.5" />
        <g className="c-eyes">
          <ellipse cx="52" cy="57" rx="3" ry="4.4" />
          <ellipse cx="67" cy="57" rx="3" ry="4.4" />
        </g>
        <circle className="c-cheek" cx="45" cy="63" r="3" />
        <circle className="c-cheek" cx="74" cy="63" r="3" />
        <path className="c-band" d="M21 47 Q50 33 80 46" />
        {who === "myuzumaru" ? <rect className="c-plate" x="47" y="34" width="20" height="10" rx="3" /> : <path className="c-plate" d="M57 38 l-9 -6 v12 z l9 -6 v12 z" />}
        <path className="c-arm" d="M24 62 Q14 40 35 24" />
        <path className="c-arm" d="M76 62 Q86 40 65 24" />
        <g className="c-ball">
          <circle className={ball} cx="50" cy="16" r="15" />
          <text x="50" y="17">{icon}</text>
        </g>
      </g>
      <g className="c-smoke">
        <circle cx="34" cy="70" r="16" />
        <circle cx="62" cy="62" r="20" />
        <circle cx="50" cy="86" r="17" />
      </g>
    </svg>
  );
}

type SceneProps = { who: CourierName; ball: string; icon: string; from: string; to: string; toName: string };

/** 渡したとき：渡した人のところから、忍びが走り出す（1.7秒） */
export function DepartScene({ who, ball, icon, from, toName }: SceneProps) {
  return (
    <div className="scene scene-depart">
      <span className="show-face">{from}</span>
      <span className="scene-runner"><Courier who={who} pose="run" ball={ball} icon={icon} /></span>
      <strong>{COURIER_LABELS[who]}が{toName}へ届けに行きました</strong>
    </div>
  );
}

/** 受け取ったとき：タマを手渡し、おじぎをして、煙とともに消える（2秒） */
export function ReceiveScene({ who, ball, icon, to }: SceneProps) {
  return (
    <div className="scene scene-receive">
      <Courier who={who} pose="hand" ball={ball} icon={icon} />
      <span className="show-face show-catch">{to}</span>
      <strong>受け取りました！</strong>
    </div>
  );
}
