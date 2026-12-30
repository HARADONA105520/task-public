import { alignDue, anchorDayFor, isValidDate, nextOccurrence, type Repeat, type RepeatUnit, WEEKDAYS, weekday } from "../../shared/dates.ts";
import { dateLabel } from "./format.ts";

/** 数字の欄は、消して打ち直す途中を許すために文字のまま持つ */
export type RepeatDraft = Omit<Repeat, "every" | "remaining" | "until" | "anchorDay"> & {
  every: string;
  end: "none" | "until" | "count";
  until: string;
  count: string;
};

export function toDraft(repeat: Repeat | null): RepeatDraft | null {
  if (!repeat) return null;
  const { unit, every, weekdays, nth, until, remaining } = repeat;
  return {
    unit, weekdays, nth,
    every: String(every),
    end: until ? "until" : remaining !== null ? "count" : "none",
    until: until ?? "",
    count: String(remaining ?? 5),
  };
}

export function fromDraft(draft: RepeatDraft) {
  return {
    unit: draft.unit,
    every: Number(draft.every),
    weekdays: draft.weekdays,
    nth: draft.nth,
    until: draft.end === "until" ? draft.until || null : null,
    remaining: draft.end === "count" ? Number(draft.count) : null,
  };
}

const UNITS: { unit: RepeatUnit; label: string; counter: string }[] = [
  { unit: "day", label: "日ごと", counter: "日ごと" },
  { unit: "week", label: "週ごと", counter: "週間ごと" },
  { unit: "month", label: "月ごと", counter: "か月ごと" },
  { unit: "year", label: "年ごと", counter: "年ごと" },
];

type Props = {
  due: string;
  value: RepeatDraft | null;
  onChange: (value: RepeatDraft | null) => void;
  /** 直す前の内容。31日始まりの基準の「日」を、画面でも正しく見せるため */
  before?: { dueOn: string | null; repeat: Repeat | null } | undefined;
};

export function RepeatFields({ due, value, onChange, before }: Props) {
  if (!isValidDate(due)) return <p className="hint">🔁 繰り返しは、期限を決めると選べます</p>;
  const change = (part: Partial<RepeatDraft>) => value && onChange({ ...value, ...part });
  const pickUnit = (unit: string) =>
    onChange(unit ? { every: "1", end: "none", until: "", count: "5", ...value, unit: unit as RepeatUnit, weekdays: unit === "week" ? [weekday(due)] : [], nth: null } : null);
  return (
    <fieldset className="repeat">
      <legend>🔁 繰り返し</legend>
      <div className="repeat-row">
        <select value={value?.unit ?? ""} onChange={(e) => pickUnit(e.target.value)} aria-label="繰り返しの単位">
          <option value="">なし</option>
          {UNITS.map((u) => <option key={u.unit} value={u.unit}>{u.label}</option>)}
        </select>
        {value && (
          <label>
            <input type="number" inputMode="numeric" min={1} max={99} required value={value.every} onChange={(e) => change({ every: e.target.value })} aria-label="間隔" />
            {UNITS.find((u) => u.unit === value.unit)?.counter}
          </label>
        )}
      </div>
      {value?.unit === "week" && (
        <div className="weekdays" role="group" aria-label="曜日">
          {[...WEEKDAYS].map((w, i) => (
            <button
              key={w}
              type="button"
              aria-pressed={value.weekdays.includes(i)}
              onClick={() => {
                const next = value.weekdays.includes(i) ? value.weekdays.filter((x) => x !== i) : [...value.weekdays, i];
                // 曜日が1つもない状態にはしない
                if (next.length > 0) change({ weekdays: next });
              }}
            >
              {w}
            </button>
          ))}
        </div>
      )}
      {value?.unit === "month" && (
        <div className="repeat-row">
          <select
            value={value.nth?.week ?? ""}
            aria-label="決め方"
            onChange={(e) => change({ nth: e.target.value ? { week: Number(e.target.value), weekday: value.nth?.weekday ?? weekday(due) } : null })}
          >
            <option value="">{anchorDayFor(due, "month", before)}日</option>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>第{n}</option>)}
            <option value={-1}>最後の</option>
          </select>
          {value.nth && (
            <select value={value.nth.weekday} aria-label="曜日" onChange={(e) => value.nth && change({ nth: { ...value.nth, weekday: Number(e.target.value) } })}>
              {[...WEEKDAYS].map((w, i) => <option key={w} value={i}>{w}曜</option>)}
            </select>
          )}
        </div>
      )}
      {value && (
        <div className="repeat-row">
          <select value={value.end} onChange={(e) => change({ end: e.target.value as RepeatDraft["end"] })} aria-label="終わり">
            <option value="none">ずっと続ける</option>
            <option value="until">日付で終わる</option>
            <option value="count">回数で終わる</option>
          </select>
          {value.end === "until" && <input type="date" required min={due} value={value.until} onChange={(e) => change({ until: e.target.value })} aria-label="終わりの日" />}
          {value.end === "count" && (
            <label>
              あと
              <input type="number" inputMode="numeric" min={1} max={999} required value={value.count} onChange={(e) => change({ count: e.target.value })} aria-label="残りの回数" />
              回
            </label>
          )}
        </div>
      )}
      {value && <Preview due={due} draft={value} anchorDay={anchorDayFor(due, value.unit, before)} />}
    </fieldset>
  );
}

/** 決めた内容が思ったとおりか、実際の日付で確かめられるようにする */
function Preview({ due, draft, anchorDay }: { due: string; draft: RepeatDraft; anchorDay: number }) {
  const repeat: Repeat = { ...fromDraft(draft), anchorDay };
  if (!Number.isInteger(repeat.every) || repeat.every < 1) return null;
  const first = alignDue(due, repeat);
  const next: string[] = [];
  for (let at = nextOccurrence(first, repeat, first); at && next.length < 2; at = nextOccurrence(at.date, at.repeat, at.date)) next.push(at.date);
  return (
    <p className="hint">
      {[first, ...next].map(dateLabel).join(" → ")}{next.length === 2 ? " …" : " で終わり"}
      {first !== due && <strong>（期限は{dateLabel(first)}になります）</strong>}
    </p>
  );
}
