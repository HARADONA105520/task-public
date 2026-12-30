-- 版2のDBの形（移行のテスト用。変えない）
CREATE TABLE holders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('member', 'external')),  -- member = 操作する家族 / external = 保育園・業者など
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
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
