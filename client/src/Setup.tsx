import { type FormEvent, useState } from "react";
import { ICON_NAMES, MEMBER_ICONS } from "../../shared/icons.ts";
import type { Holder } from "./api.ts";
import type { Store } from "./store.ts";

export function Setup({ run, onDone }: { run: Store["run"]; onDone: (viewerId: number) => void }) {
  const [mine, setMine] = useState("");
  const [theirs, setTheirs] = useState("");
  const [icons, setIcons] = useState<[string, string]>(["🐻", "🐰"]);
  const [withSamples, setWithSamples] = useState(true);
  const [checked, setChecked] = useState(false);
  const mineError = mine.trim() ? null : "あなたの呼び名を入れてください";
  const theirsError = !theirs.trim() ? "相手の呼び名を入れてください" : theirs.trim() === mine.trim() ? "2人の呼び名は、別々にしてください" : null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setChecked(true);
    if (mineError || theirsError) {
      (e.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>(`[name="${mineError ? "my-name" : "their-name"}"]`)?.focus();
      return;
    }
    const result = await run("setup", { names: [mine, theirs], icons, withSamples });
    if (result) onDone(result.memberIds[0]);
  }
  return (
    <main className="welcome">
      <Logo />
      <p className="welcome-play" aria-hidden="true"><span>{icons[0]}</span><i /><span>{icons[1]}</span></p>
      <p>そのタマ、いまどっち？</p>
      <form className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span>あなたの呼び名</span>
          <input name="my-name" value={mine} onChange={(e) => setMine(e.target.value)} aria-invalid={checked && mineError !== null} maxLength={20} autoFocus />
          {checked && mineError && <span className="field-error" role="alert">{mineError}</span>}
        </label>
        <Animals name="mine" value={icons[0]} taken={icons[1]} onChange={(i) => setIcons([i, icons[1]])} label="あなたのキャラ" />
        <label className="field">
          <span>相手の呼び名</span>
          <input name="their-name" value={theirs} onChange={(e) => setTheirs(e.target.value)} aria-invalid={checked && theirsError !== null} maxLength={20} />
          {checked && theirsError && <span className="field-error" role="alert">{theirsError}</span>}
        </label>
        <Animals name="theirs" value={icons[1]} taken={icons[0]} onChange={(i) => setIcons([icons[0], i])} label="相手のキャラ" />
        <label>
          <input type="checkbox" checked={withSamples} onChange={(e) => setWithSamples(e.target.checked)} /> 見本のタスクを入れて始める
        </label>
        <button type="submit" className="btn btn-primary btn-wide">はじめる</button>
      </form>
    </main>
  );
}

function Animals({ name, value, taken, onChange, label }: { name: string; value: string; taken: string; onChange: (icon: string) => void; label: string }) {
  return (
    <fieldset className="animals">
      <legend className="sr-only">{label}</legend>
      {MEMBER_ICONS.slice(0, 12).map((i) => (
        <label key={i}>
          <input className="sr-only" type="radio" name={name} checked={value === i} disabled={taken === i} onChange={() => onChange(i)} aria-label={ICON_NAMES[i]} />
          <span>{i}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function ChooseViewer({ members, onChoose }: { members: Holder[]; onChoose: (id: number) => void }) {
  return (
    <main className="welcome">
      <Logo />
      <p>この端末を使うのは、どちらですか？</p>
      <div className="choose">
        {members.map((m) => (
          <button key={m.id} type="button" className="btn btn-wide" onClick={() => onChoose(m.id)}><span className="choose-face">{m.icon}</span> {m.name}</button>
        ))}
      </div>
    </main>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <i aria-hidden="true" />
      タマどこ
    </span>
  );
}
