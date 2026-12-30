// DBの形。Muse の Space へ移すときは、これを Drizzle の sqliteTable に書き写す（docs/design.md）。

export const SCHEMA_VERSION = 4;

const TASKS_COLUMNS = `
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  series_id INTEGER,                                        -- 繰り返しでつながる最初の回の id。履歴を回をまたいで見せる
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  links TEXT NOT NULL DEFAULT '[]',                         -- [{ label, value }]。URL・電話番号など
  category_id INTEGER REFERENCES categories(id),
  do_on TEXT,                                               -- やる日
  do_time TEXT,
  due_on TEXT,                                              -- 期限
  due_time TEXT,
  remind_at TEXT,                                           -- 知らせる日時（日本時間の YYYY-MM-DDTHH:MM）
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  holder_id INTEGER REFERENCES holders(id),                 -- いまタマを持っている人。NULL = 未定（どちらでも）
  first_holder_id INTEGER REFERENCES holders(id),           -- 繰り返しの次回分は、この人から始まる
  ball_since INTEGER NOT NULL,
  delivering_from INTEGER REFERENCES holders(id),           -- 配達中のとき、渡した家族。NULL = 受け取り済みか、確認がいらない
  watcher_id INTEGER REFERENCES holders(id),                -- 外にタマがある間、様子を聞く家族。外にある間は必ずいる
  follow_up_on TEXT,                                        -- 外にタマがある間、様子を聞く日
  wait_kind TEXT,                                           -- shared/waits.ts
  wait_for TEXT NOT NULL DEFAULT '',                        -- 何を待っているか
  repeat TEXT,                                              -- shared/dates.ts の Repeat を JSON で
  next_task_id INTEGER REFERENCES tasks(id),                -- 完了時に作られた次回分
  version INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES holders(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  done_by INTEGER REFERENCES holders(id),
  done_at INTEGER,
  deleted_at INTEGER`;

const EVENTS_COLUMNS = `
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  type TEXT NOT NULL,                                       -- actions.ts の EventType
  actor_id INTEGER REFERENCES holders(id),
  from_id INTEGER REFERENCES holders(id),
  to_id INTEGER REFERENCES holders(id),
  message TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL`;

export const SCHEMA_SQL = `
CREATE TABLE holders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('member', 'external')),  -- member = 操作する家族 / external = 保育園・業者など
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',                           -- 電話番号やURL
  seen_event_id INTEGER NOT NULL DEFAULT 0,                   -- この人が「新着」で見終えたところ
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tasks (${TASKS_COLUMNS}
);
CREATE INDEX tasks_series ON tasks(series_id);

CREATE TABLE steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  title TEXT NOT NULL,
  holder_id INTEGER REFERENCES holders(id),                   -- この手順をやる人。NULL = 決めていない
  due_on TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL
);
CREATE INDEX steps_task ON steps(task_id, sort);

CREATE TABLE events (${EVENTS_COLUMNS}
);
CREATE INDEX events_task ON events(task_id, id);
`;

/** 版1（絵文字がなかったころ）のDBを、版2にする */
export const MIGRATE_1_TO_2 = `
ALTER TABLE holders ADD COLUMN icon TEXT NOT NULL DEFAULT '🏢';
UPDATE holders SET icon = '🐰' WHERE kind = 'member';
UPDATE holders SET icon = '🐻' WHERE id = (SELECT MIN(id) FROM holders WHERE kind = 'member');
UPDATE holders SET icon = CASE name WHEN '保育園' THEN '🏫' WHEN '業者' THEN '🔧' WHEN '役所' THEN '🏛️' ELSE icon END WHERE kind = 'external';
ALTER TABLE categories ADD COLUMN icon TEXT NOT NULL DEFAULT '✨';
UPDATE categories SET icon = CASE name WHEN '育児' THEN '🧸' WHEN '家事' THEN '🧹' WHEN 'お金' THEN '💰'
  WHEN '手続き' THEN '📝' WHEN '買い物' THEN '🛒' ELSE icon END;
`;

/**
 * 版2のDBを、版3（未定・待ちの種類・やる日・細かい繰り返し・回をまたぐ履歴）にする。
 * NOT NULL や CHECK は後から外せないので、表を作り直して写す。外部キーを切った状態で実行すること。
 */
export const MIGRATE_2_TO_3 = `
ALTER TABLE holders ADD COLUMN contact TEXT NOT NULL DEFAULT '';
ALTER TABLE holders ADD COLUMN seen_event_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE steps ADD COLUMN holder_id INTEGER REFERENCES holders(id);
ALTER TABLE steps ADD COLUMN due_on TEXT;

CREATE TABLE tasks_new (${TASKS_COLUMNS}
);
INSERT INTO tasks_new (id, series_id, title, note, category_id, due_on, status, holder_id, first_holder_id, ball_since,
  watcher_id, follow_up_on, wait_kind, wait_for, repeat, next_task_id, version, created_by, created_at, updated_at, done_by, done_at, deleted_at)
WITH RECURSIVE chain(id, root) AS (
  SELECT id, id FROM tasks WHERE id NOT IN (SELECT next_task_id FROM tasks WHERE next_task_id IS NOT NULL)
  UNION ALL
  SELECT t.next_task_id, chain.root FROM chain JOIN tasks t ON t.id = chain.id WHERE t.next_task_id IS NOT NULL
)
SELECT t.id, chain.root, t.title, t.note, t.category_id, t.due_on, t.status, t.holder_id, t.first_holder_id, t.ball_since,
  CASE WHEN h.kind = 'external' THEN coalesce(t.watcher_id, (SELECT MIN(id) FROM holders WHERE kind = 'member')) END,
  t.follow_up_on,
  CASE WHEN h.kind != 'external' OR t.ball_note = '' THEN NULL WHEN t.ball_note LIKE '%見積%' THEN 'estimate'
    WHEN t.ball_note LIKE '%返事%' THEN 'reply' WHEN t.ball_note LIKE '%審査%' OR t.ball_note LIKE '%結果%' THEN 'result' END,
  '',
  CASE WHEN t.repeat_unit IS NOT NULL THEN
    '{"unit":"' || t.repeat_unit || '","every":' || t.repeat_every || ',"anchorDay":' || t.repeat_anchor_day ||
    ',"weekdays":[],"nth":null,"until":null,"remaining":null}' END,
  t.next_task_id, t.version,
  (SELECT actor_id FROM events WHERE task_id = t.id AND type = 'created'), t.created_at, t.updated_at,
  CASE WHEN t.status = 'done' THEN (SELECT actor_id FROM events WHERE task_id = t.id AND type = 'done' ORDER BY id DESC LIMIT 1) END,
  t.done_at, t.deleted_at
FROM tasks t JOIN chain ON chain.id = t.id JOIN holders h ON h.id = t.holder_id;
DROP TABLE tasks;
ALTER TABLE tasks_new RENAME TO tasks;
CREATE INDEX tasks_series ON tasks(series_id);

CREATE TABLE events_new (${EVENTS_COLUMNS}
);
INSERT INTO events_new SELECT id, task_id, type, actor_id, from_id, to_id, message, at FROM events;
DROP TABLE events;
ALTER TABLE events_new RENAME TO events;
CREATE INDEX events_task ON events(task_id, id);
UPDATE holders SET seen_event_id = (SELECT coalesce(MAX(id), 0) FROM events);
`;

/** 版3のDBを、版4（配達中）にする。それまでに渡したタマは、受け取り済みとして扱う */
export const MIGRATE_3_TO_4 = `
ALTER TABLE tasks ADD COLUMN delivering_from INTEGER REFERENCES holders(id);
`;

export const DEFAULT_CATEGORIES = [
  { name: "育児", color: "#d9486e", icon: "🧸" },
  { name: "家事", color: "#1f8a70", icon: "🧹" },
  { name: "お金", color: "#b7791f", icon: "💰" },
  { name: "手続き", color: "#4263c9", icon: "📝" },
  { name: "買い物", color: "#8a4fbf", icon: "🛒" },
  { name: "その他", color: "#66757a", icon: "✨" },
];

export const DEFAULT_EXTERNALS = [
  { name: "保育園", icon: "🏫" },
  { name: "業者", icon: "🔧" },
  { name: "役所", icon: "🏛️" },
];
