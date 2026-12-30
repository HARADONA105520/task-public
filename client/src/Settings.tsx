import { type FormEvent, useState } from "react";
import { CATEGORY_ICONS, EXTERNAL_ICONS, MEMBER_ICONS } from "../../shared/icons.ts";
import type { Category, Holder } from "./api.ts";
import { useApp } from "./store.ts";
import { IconPicker, Modal } from "./ui.tsx";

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
  const { state, run } = useApp();
  // 2人が同じキャラになると、誰から誰へ渡ったか分からなくなる
  const taken = state.holders.find((h) => h.kind === "member" && h.id !== holder.id)?.icon;
  const [name, setName] = useState(holder.name);
  const [icon, setIcon] = useState(holder.icon);
  const [contact, setContact] = useState(holder.contact);
  const changed = name !== holder.name || icon !== holder.icon || contact !== holder.contact;
  return (
    <form
      className="setting-row"
      onSubmit={(e) => {
        e.preventDefault();
        void run("saveHolder", { id: holder.id, name, icon, contact }, "保存しました");
      }}
    >
      <IconPicker icons={holder.kind === "member" ? MEMBER_ICONS.filter((i) => i !== taken) : EXTERNAL_ICONS} value={icon} onChange={setIcon} label={`${holder.name}の絵文字`} />
      <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={20} aria-label={`${holder.name}の名前`} />
      {holder.kind === "external" && (
        <input className="setting-contact" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={200} placeholder="電話番号・URL（任意）" aria-label={`${holder.name}の連絡先`} />
      )}
      {changed && <button type="submit" className="btn btn-small btn-primary">保存</button>}
      {holder.kind === "external" && !changed && (
        <button type="button" className="btn btn-quiet" onClick={() => run("archiveHolder", { id: holder.id }, "選択肢から外しました")}>外す</button>
      )}
    </form>
  );
}

function AddHolder() {
  const { run } = useApp();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState(EXTERNAL_ICONS[0] as string);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await run("saveHolder", { name, icon }, "追加しました")) setName("");
  }
  return (
    <form className="setting-row" onSubmit={submit}>
      <IconPicker icons={EXTERNAL_ICONS} value={icon} onChange={setIcon} label="新しい渡し先の絵文字" />
      <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={20} placeholder="例：小児科" aria-label="新しい渡し先の名前" />
      <button type="submit" className="btn btn-small">追加</button>
    </form>
  );
}

function CategoryRow({ category }: { category?: Category }) {
  const { run } = useApp();
  const [name, setName] = useState(category?.name ?? "");
  const [color, setColor] = useState(category?.color ?? "#5a7f8c");
  const [icon, setIcon] = useState(category?.icon ?? (CATEGORY_ICONS[0] as string));
  const changed = !category || name !== category.name || color !== category.color || icon !== category.icon;
  return (
    <form
      className="setting-row"
      onSubmit={(e) => {
        e.preventDefault();
        void run("saveCategory", { ...(category && { id: category.id }), name, color, icon }, category ? "保存しました" : "追加しました");
      }}
    >
      <IconPicker icons={CATEGORY_ICONS} value={icon} onChange={setIcon} label="カテゴリの絵文字" />
      <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="色" />
      <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={20} placeholder="新しいカテゴリ" aria-label="カテゴリの名前" />
      {changed && <button type="submit" className={`btn btn-small ${category ? "btn-primary" : ""}`}>{category ? "保存" : "追加"}</button>}
      {category && !changed && (
        <button type="button" className="btn btn-quiet" onClick={() => run("saveCategory", { ...category, archived: true }, "カテゴリを隠しました")}>隠す</button>
      )}
    </form>
  );
}
