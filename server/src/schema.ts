// DBの形。Muse の Space へ移すときは、これを Drizzle の sqliteTable に書き写す（docs/muse-space.md）。

export const SCHEMA_VERSION = 1;

export const SCHEMA_SQL = `
CREATE TABLE holders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('member', 'external')),  -- member = 操作する家族 / external = 保育園・業者など
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id),
  due_on TEXT,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  holder_id INTEGER NOT NULL REFERENCES holders(id),        -- いまタマを持っている人
  first_holder_id INTEGER NOT NULL REFERENCES holders(id),  -- 繰り返しの次回分は、この人から始まる
  ball_note TEXT NOT NULL DEFAULT '',                       -- 渡すときのひとこと
  ball_since INTEGER NOT NULL,
  watcher_id INTEGER REFERENCES holders(id),                -- 外にタマがある間、気にかける家族
  follow_up_on TEXT,                                        -- 外にタマがある間、様子を聞く日
  repeat_unit TEXT CHECK (repeat_unit IN ('day', 'week', 'month', 'year')),
  repeat_every INTEGER,
  repeat_anchor_day INTEGER,
  next_task_id INTEGER REFERENCES tasks(id),                -- 完了時に作られた次回分
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  done_at INTEGER,
  deleted_at INTEGER
);

CREATE TABLE steps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  title TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL
);
CREATE INDEX steps_task ON steps(task_id, sort);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  type TEXT NOT NULL CHECK (type IN ('created', 'passed', 'done', 'reopened', 'due_changed')),
  actor_id INTEGER REFERENCES holders(id),
  from_id INTEGER REFERENCES holders(id),
  to_id INTEGER REFERENCES holders(id),
  message TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX events_task ON events(task_id, id);
`;

export const DEFAULT_CATEGORIES = [
  { name: "育児", color: "#d9486e" },
  { name: "家事", color: "#1f8a70" },
  { name: "お金", color: "#b7791f" },
  { name: "手続き", color: "#4263c9" },
  { name: "買い物", color: "#8a4fbf" },
  { name: "その他", color: "#66757a" },
];

export const DEFAULT_EXTERNALS = ["保育園", "業者", "役所"];
