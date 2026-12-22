CREATE TABLE workstreams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  aliases TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT
);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('open','closed','resolved','cancelled')),
  workstream_id TEXT NOT NULL REFERENCES workstreams(id),
  source TEXT NOT NULL CHECK (source IN ('manual','claude')),
  source_link TEXT,
  external_ref TEXT UNIQUE,
  sort_key REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status_changed_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE item_people (item_id TEXT, person_id TEXT, PRIMARY KEY (item_id, person_id));
CREATE TABLE item_tags   (item_id TEXT, tag_id TEXT,    PRIMARY KEY (item_id, tag_id));

CREATE TABLE views (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  workstream_ids TEXT NOT NULL DEFAULT '[]',
  person_ids TEXT NOT NULL DEFAULT '[]',
  tag_ids TEXT NOT NULL DEFAULT '[]',
  tag_match TEXT NOT NULL DEFAULT 'any' CHECK (tag_match IN ('any','all')),
  show_closed INTEGER NOT NULL DEFAULT 1,
  is_system INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL
);

CREATE TABLE deleted_records (table_name TEXT, record_id TEXT, deleted_at TEXT);

CREATE INDEX idx_items_status ON items(status);
CREATE INDEX idx_items_workstream ON items(workstream_id);
CREATE INDEX idx_items_updated ON items(updated_at);
