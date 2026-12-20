-- Staff logins and timesheets (feature "staff", off by default), and a language per customer (feature "spanish").
CREATE TABLE IF NOT EXISTS staff (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS timesheets (id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL, date TEXT NOT NULL, clock_in TEXT NOT NULL, clock_out TEXT);
CREATE INDEX IF NOT EXISTS timesheets_staff ON timesheets(staff_id, date);
ALTER TABLE sessions ADD COLUMN staff_id INTEGER;
ALTER TABLE customers ADD COLUMN language TEXT NOT NULL DEFAULT 'en';
