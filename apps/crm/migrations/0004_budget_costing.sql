-- The yearly budget (drives prices), production time per line item (clock-ins), job costing, and the Ask Claude log.
CREATE TABLE IF NOT EXISTS budgets (id INTEGER PRIMARY KEY AUTOINCREMENT, year INTEGER NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', data TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS time_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, visit_id INTEGER NOT NULL, job_id INTEGER, plan_id INTEGER, item_id INTEGER, quote_line_id INTEGER,
  name TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, est_minutes REAL NOT NULL DEFAULT 0, people INTEGER NOT NULL DEFAULT 1, staff_id INTEGER,
  started_at TEXT, ended_at TEXT, minutes REAL, source TEXT NOT NULL DEFAULT 'clock', created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS time_entries_visit ON time_entries(visit_id);
CREATE INDEX IF NOT EXISTS time_entries_item ON time_entries(item_id);
ALTER TABLE visits ADD COLUMN costed_at TEXT;
ALTER TABLE visits ADD COLUMN cost_note TEXT;
CREATE TABLE IF NOT EXISTS ask_log (id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, answer TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'claude', created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS learned_dismissed (key TEXT PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime('now')));
