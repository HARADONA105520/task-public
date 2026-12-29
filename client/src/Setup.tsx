import { type FormEvent, useState } from "react";
import type { Holder } from "./api.ts";
import type { Store } from "./store.ts";

export function Setup({ run, onDone }: { run: Store["run"]; onDone: (viewerId: number) => void }) {
  const [mine, setMine] = useState("");
  const [theirs, setTheirs] = useState("");
  const [withSamples, setWithSamples] = useState(true);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const result = await run("setup", { names: [mine, theirs], withSamples });
    if (result) onDone(result.memberIds[0]);
  }
  return (
    <main className="welcome">
      <Logo />
      <p>家族のタスクが、いま誰のところにあるかをひと目で。</p>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>あなたの呼び名</span>
          <input value={mine} onChange={(e) => setMine(e.target.value)} required maxLength={20} autoFocus />
        </label>
        <label className="field">
          <span>相手の呼び名</span>
          <input value={theirs} onChange={(e) => setTheirs(e.target.value)} required maxLength={20} />
        </label>
        <label>
          <input type="checkbox" checked={withSamples} onChange={(e) => setWithSamples(e.target.checked)} /> 見本のタスクを入れて始める
        </label>
        <button type="submit" className="btn btn-primary btn-wide">はじめる</button>
      </form>
    </main>
  );
}

export function ChooseViewer({ members, onChoose }: { members: Holder[]; onChoose: (id: number) => void }) {
  return (
    <main className="welcome">
      <Logo />
      <p>この端末を使うのは、どちらですか？</p>
      <div className="choose">
        {members.map((m) => (
          <button key={m.id} type="button" className="btn btn-wide" onClick={() => onChoose(m.id)}>{m.name}</button>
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
