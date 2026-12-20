-- Receipts: a photo of what was bought, filed to a job or to overhead with a category.
CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, file_key TEXT, content_type TEXT,
  vendor TEXT, amount_cents INTEGER, spent_on TEXT NOT NULL DEFAULT (date('now')),
  bucket TEXT, job_id INTEGER, category TEXT, note TEXT,
  status TEXT NOT NULL DEFAULT 'new', read_by TEXT, suggested_category TEXT, is_sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS receipts_job ON receipts(job_id);
CREATE INDEX IF NOT EXISTS receipts_spent ON receipts(spent_on);
