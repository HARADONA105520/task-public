import { type FormEvent, useState } from "react";
import type { Category, Holder } from "./api.ts";
import { useApp } from "./store.ts";
import { Ball, Modal } from "./ui.tsx";

export function Settings({ onClose }: { onClose: () => void }) {
  const { state, run } = useApp();
  const active = state.holders.filter((h) => !h.archived);
  return (
    <Modal title="設定" onClose={onClose}>
      <section>
        <h3>家族</h3>
        {active.filter((h) => h.kind === "member").map((h) => <HolderRow key={h.id} holder={h} />)}
      </section>
      <section>
        <h3>家族の外の渡し先</h3>
        {active.filter((h) => h.kind === "external").map((h) => <HolderRow key={h.id} holder={h} />)}
        <AddHolder />
      </section>
      <section>
        <h3>カテゴリ</h3>
        {state.categories.filter((c) => !c.archived).map((c) => <CategoryRow key={c.id} category={c} />)}
        {state.categories.filter((c) => c.archived).map((c) => (
          <div key={c.id} className="setting-row setting-hidden">
            <span>{c.name}（隠しています）</span>
            <button type="button" className="btn btn-quiet" onClick={() => run("saveCategory", { ...c, archived: false }, "カテゴリを戻しました")}>戻す</button>
          </div>
        ))}
        <CategoryRow key={`new-${state.categories.length}`} />
      </section>
    </Modal>
  );
}

function HolderRow({ holder }: { holder: Holder }) {
  const { run } = useApp();
  const [name, setName] = useState(holder.name);
  return (
    <form
      className="setting-row"
      onSubmit={(e) => {
        e.preventDefault();
        void run("saveHolder", { id: holder.id, name }, "保存しました");
      }}
    >
      <Ball holder={holder} size="s" />
      <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={20} aria-label={`${holder.name}の名前`} />
      {name !== holder.name && <button type="submit" className="btn btn-small btn-primary">保存</button>}
      {holder.kind === "external" && name === holder.name && (
        <button type="button" className="btn btn-quiet" onClick={() => run("archiveHolder", { id: holder.id }, "選択肢から外しました")}>外す</button>
      )}
    </form>
  );
}

function AddHolder() {
  const { run } = useApp();
  const [name, setName] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await run("saveHolder", { name }, "追加しました")) setName("");
  }
  return (
    <form className="setting-row" onSubmit={submit}>
      <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={20} placeholder="例：小児科" aria-label="新しい渡し先の名前" />
      <button type="submit" className="btn btn-small">追加</button>
    </form>
  );
}

function CategoryRow({ category }: { category?: Category }) {
  const { run } = useApp();
  const [name, setName] = useState(category?.name ?? "");
  const [color, setColor] = useState(category?.color ?? "#5a7f8c");
  const changed = !category || name !== category.name || color !== category.color;
  return (
    <form
      className="setting-row"
      onSubmit={(e) => {
        e.preventDefault();
        void run("saveCategory", { ...(category && { id: category.id }), name, color }, category ? "保存しました" : "追加しました");
      }}
    >
      <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="色" />
      <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={20} placeholder="新しいカテゴリ" aria-label="カテゴリの名前" />
      {changed && <button type="submit" className={`btn btn-small ${category ? "btn-primary" : ""}`}>{category ? "保存" : "追加"}</button>}
      {category && !changed && (
        <button type="button" className="btn btn-quiet" onClick={() => run("saveCategory", { ...category, archived: true }, "カテゴリを隠しました")}>隠す</button>
      )}
    </form>
  );
}
