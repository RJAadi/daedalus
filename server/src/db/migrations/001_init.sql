-- Daedalus schema 1. Timestamps are ISO-8601 UTC strings. Every user
-- item has an owner, 'local' until accounts exist.

-- Parent links (section.notebook_id, page.section_id, page.parent_page_id) have
-- no foreign keys: an item in Trash outlives the purge of a parent it was
-- deleted from separately, and restore puts it into "Restored" (repo/trash.ts).
-- Trash: deleting an item sets one deleted_at on it and its live descendants;
-- deleted_root = 1 marks the item the user deleted.

CREATE TABLE notebook (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL DEFAULT 'local',
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  position TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_root INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE section (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL DEFAULT 'local',
  notebook_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  position TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_root INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX section_notebook ON section (notebook_id);

CREATE TABLE page (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL DEFAULT 'local',
  section_id TEXT NOT NULL,
  parent_page_id TEXT,
  title TEXT NOT NULL,
  page_date TEXT NOT NULL,
  position TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  deleted_root INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX page_section ON page (section_id);
CREATE INDEX page_parent ON page (parent_page_id);

-- A box goes with its page. Geometry and document are versioned separately.
CREATE TABLE box (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL DEFAULT 'local',
  page_id TEXT NOT NULL REFERENCES page (id) ON DELETE CASCADE,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  width REAL, -- NULL = automatic
  z INTEGER NOT NULL,
  geom_version INTEGER NOT NULL DEFAULT 1,
  doc TEXT NOT NULL, -- ProseMirror JSON
  text TEXT NOT NULL DEFAULT '', -- docSearchText(doc).text: all but code, for search
  code TEXT NOT NULL DEFAULT '', -- docSearchText(doc).code: the code blocks' text, for search
  doc_version INTEGER NOT NULL DEFAULT 1,
  conflict_of TEXT, -- the box this is a conflict copy of
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX box_page ON box (page_id);

-- The diagrams and assets a box's document references, rewritten on each doc
-- save. Used to reindex boxes when a diagram changes and to find orphans.
CREATE TABLE box_ref (
  box_id TEXT NOT NULL REFERENCES box (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('diagram', 'asset')),
  ref_id TEXT NOT NULL,
  PRIMARY KEY (box_id, kind, ref_id)
) WITHOUT ROWID;
CREATE INDEX box_ref_target ON box_ref (kind, ref_id);

CREATE TABLE diagram (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL DEFAULT 'local',
  xml TEXT NOT NULL, -- draw.io source of truth
  svg TEXT NOT NULL, -- preview
  draft_xml TEXT, -- autosave from an open editor
  draft_base_version INTEGER, -- the version that editor opened; set exactly when draft_xml is
  labels TEXT NOT NULL DEFAULT '', -- labelsFromXml(xml), one per line, for search
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Bytes live on disk at $DATA_DIR/assets/<sha256>.
CREATE TABLE asset (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL DEFAULT 'local',
  sha256 TEXT NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  size INTEGER NOT NULL,
  filename TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (owner, sha256)
);

CREATE TABLE setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL -- JSON
);

CREATE TABLE secret (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per page title (box_id NULL, the other columns '') and one per box
-- (title ''; text and code = box.text and box.code; labels = the labels of the
-- diagrams it references). Apart, so a hit says which part matched.
CREATE VIRTUAL TABLE search USING fts5(
  title,
  text,
  code,
  labels,
  page_id UNINDEXED,
  box_id UNINDEXED,
  tokenize = 'unicode61 remove_diacritics 2'
);

-- The rowid of each search row, by page title (box_id NULL) or box. FTS5 finds
-- a row directly only by rowid (or MATCH), so reindexing and deleting go
-- through this map instead of scanning the UNINDEXED columns.
CREATE TABLE search_row (
  rowid INTEGER PRIMARY KEY, -- = search.rowid
  page_id TEXT NOT NULL,
  box_id TEXT
);
CREATE INDEX search_row_page ON search_row (page_id);
CREATE UNIQUE INDEX search_row_title ON search_row (page_id) WHERE box_id IS NULL;
CREATE UNIQUE INDEX search_row_box ON search_row (box_id) WHERE box_id IS NOT NULL;

-- When each scheduled job (backup, cleanup) last ran, epoch ms. Server state,
-- like `secret`: backups leave it out and a restore keeps it.
CREATE TABLE job_run (
  job TEXT PRIMARY KEY,
  ran_at INTEGER NOT NULL
);
