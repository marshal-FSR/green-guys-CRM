-- Green Guys CRM: every table. Money is stored in cents (whole numbers) so totals never drift by a penny.

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS features (key TEXT PRIMARY KEY, on_off INTEGER NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS labels (key TEXT PRIMARY KEY, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, device TEXT);
CREATE TABLE IF NOT EXISTS login_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, remember INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, company TEXT, notes TEXT,
  status TEXT NOT NULL DEFAULT 'active', source TEXT, stripe_customer_id TEXT, autopay INTEGER NOT NULL DEFAULT 0,
  is_sample INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, name TEXT, phone TEXT, email TEXT, is_primary INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS contacts_customer ON contacts(customer_id);
CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, address TEXT NOT NULL, neighborhood TEXT,
  lat REAL, lng REAL, access_notes TEXT, gate_code TEXT, dog TEXT, parking TEXT, irrigation TEXT, no_mow TEXT, preferences TEXT,
  areas_geojson TEXT, lawn_sqft INTEGER NOT NULL DEFAULT 0, beds_sqft INTEGER NOT NULL DEFAULT 0, hardscape_sqft INTEGER NOT NULL DEFAULT 0, hedge_ft INTEGER NOT NULL DEFAULT 0,
  tax_rate REAL, tax_code TEXT, home_weekday INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS properties_customer ON properties(customer_id);

CREATE TABLE IF NOT EXISTS price_book_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT, unit TEXT NOT NULL,
  cost_cents INTEGER NOT NULL DEFAULT 0, price_cents INTEGER NOT NULL, minutes_per_unit REAL NOT NULL DEFAULT 0,
  taxable INTEGER NOT NULL DEFAULT 1, recurring_default TEXT, measure TEXT, weather_sensitive INTEGER NOT NULL DEFAULT 0, is_guess INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS pipeline_stages (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL, stale_days INTEGER NOT NULL DEFAULT 7);

CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, property_id INTEGER NOT NULL, title TEXT NOT NULL DEFAULT 'Landscaping quote',
  status TEXT NOT NULL DEFAULT 'draft', chosen_option_id INTEGER, stage_key TEXT NOT NULL DEFAULT 'quote_sent', stage_changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  deposit_pct REAL NOT NULL DEFAULT 0, terms_version_id INTEGER, parent_quote_id INTEGER, kind TEXT NOT NULL DEFAULT 'quote',
  plan_id INTEGER, sent_at TEXT, opened_at TEXT, signed_at TEXT, expires_at TEXT, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS quotes_customer ON quotes(customer_id);
CREATE TABLE IF NOT EXISTS quote_options (id INTEGER PRIMARY KEY AUTOINCREMENT, quote_id INTEGER NOT NULL, tier TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, blurb TEXT);
CREATE TABLE IF NOT EXISTS quote_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, option_id INTEGER NOT NULL, item_id INTEGER, name TEXT NOT NULL, unit TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1, price_cents INTEGER NOT NULL, cost_cents INTEGER NOT NULL DEFAULT 0, minutes_per_unit REAL NOT NULL DEFAULT 0,
  taxable INTEGER NOT NULL DEFAULT 1, recurring TEXT, weather_sensitive INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS quote_lines_option ON quote_lines(option_id);

CREATE TABLE IF NOT EXISTS service_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, property_id INTEGER NOT NULL, quote_id INTEGER, name TEXT NOT NULL,
  frequency_by_month TEXT NOT NULL, season_start TEXT, season_end TEXT, home_weekday INTEGER, billing_mode TEXT NOT NULL DEFAULT 'per_visit',
  price_cents INTEGER NOT NULL, season_total_cents INTEGER NOT NULL DEFAULT 0, planned_minutes INTEGER NOT NULL DEFAULT 45, weather_sensitive INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active', paused_until TEXT, renewal_status TEXT NOT NULL DEFAULT 'none', renewal_price_cents INTEGER, year INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, property_id INTEGER NOT NULL, quote_id INTEGER, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled', price_cents INTEGER NOT NULL DEFAULT 0, materials_json TEXT, dump_fees_cents INTEGER NOT NULL DEFAULT 0, other_costs_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT, property_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, plan_id INTEGER, job_id INTEGER,
  date TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, crew INTEGER NOT NULL DEFAULT 1, title TEXT NOT NULL, checklist TEXT,
  planned_minutes INTEGER NOT NULL DEFAULT 45, price_cents INTEGER NOT NULL DEFAULT 0, weather_sensitive INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'scheduled', proposed INTEGER NOT NULL DEFAULT 0,
  started_at TEXT, finished_at TEXT, start_lat REAL, start_lng REAL, finish_lat REAL, finish_lng REAL,
  crew_notes TEXT, customer_notes TEXT, invoice_id INTEGER, skip_requested INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS visits_date ON visits(date);
CREATE INDEX IF NOT EXISTS visits_property ON visits(property_id);
CREATE TABLE IF NOT EXISTS visit_photos (id INTEGER PRIMARY KEY AUTOINCREMENT, visit_id INTEGER, property_id INTEGER, kind TEXT NOT NULL, r2_key TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS visit_materials (id INTEGER PRIMARY KEY AUTOINCREMENT, visit_id INTEGER NOT NULL, name TEXT NOT NULL, qty REAL NOT NULL, unit TEXT NOT NULL, cost_cents INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS chemical_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, visit_id INTEGER NOT NULL, product TEXT NOT NULL, epa_reg TEXT, rate TEXT, area TEXT, wind_mph REAL, temp_f REAL,
  applicator TEXT, wsda_license TEXT, applied_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, property_id INTEGER, quote_id INTEGER, job_id INTEGER, kind TEXT NOT NULL DEFAULT 'standard',
  status TEXT NOT NULL DEFAULT 'draft', number TEXT, issue_date TEXT, due_date TEXT, tax_rate REAL NOT NULL DEFAULT 0,
  subtotal_cents INTEGER NOT NULL DEFAULT 0, tax_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0, paid_cents INTEGER NOT NULL DEFAULT 0,
  deposit_applied_cents INTEGER NOT NULL DEFAULT 0, period TEXT, sent_at TEXT, last_reminded_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS invoice_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL, visit_id INTEGER, name TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, unit_cents INTEGER NOT NULL, taxable INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER, customer_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL, method TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'succeeded',
  stripe_id TEXT, is_test INTEGER NOT NULL DEFAULT 0, note TEXT, failure TEXT, refunded_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS payment_methods (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, stripe_pm_id TEXT, kind TEXT NOT NULL, label TEXT NOT NULL, consent_text TEXT, consent_at TEXT, active INTEGER NOT NULL DEFAULT 1, simulate_fail INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS contract_terms (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS signatures (
  id TEXT PRIMARY KEY, quote_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, signer_name TEXT, signer_email TEXT, signer_phone TEXT, link_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting', code_hash TEXT, code_sent_at TEXT, code_confirmed INTEGER NOT NULL DEFAULT 0, consent INTEGER NOT NULL DEFAULT 0,
  typed_name TEXT, signature_png TEXT, option_id INTEGER, signed_at TEXT, ip TEXT, user_agent TEXT, content_sha256 TEXT, terms_sha256 TEXT, pdf_key TEXT, pdf_sha256 TEXT, in_person INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS documents (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, quote_id INTEGER, signature_id TEXT, name TEXT NOT NULL, r2_key TEXT NOT NULL, sha256 TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER, direction TEXT NOT NULL DEFAULT 'out', channel TEXT NOT NULL, to_addr TEXT, subject TEXT, body TEXT NOT NULL,
  template TEXT, status TEXT NOT NULL DEFAULT 'queued', hold_reason TEXT, send_after TEXT, sent_at TEXT, read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS message_templates (key TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT, body TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER, name TEXT NOT NULL, phone TEXT, email TEXT, address TEXT, need TEXT NOT NULL, photo_keys TEXT,
  source TEXT NOT NULL DEFAULT 'form', status TEXT NOT NULL DEFAULT 'new', quote_id INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS skip_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, visit_id INTEGER, plan_id INTEGER, kind TEXT NOT NULL, from_date TEXT, to_date TEXT, note TEXT, status TEXT NOT NULL DEFAULT 'waiting', created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS custom_fields (id INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT NOT NULL, label TEXT NOT NULL, type TEXT NOT NULL, options TEXT, position INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS custom_values (field_id INTEGER NOT NULL, entity_id INTEGER NOT NULL, value TEXT, PRIMARY KEY (field_id, entity_id));
CREATE TABLE IF NOT EXISTS saved_views (id INTEGER PRIMARY KEY AUTOINCREMENT, page TEXT NOT NULL, name TEXT NOT NULL, query TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')), who TEXT NOT NULL DEFAULT 'owner', customer_id INTEGER, entity TEXT, entity_id TEXT, action TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS audit_customer ON audit_log(customer_id);
CREATE TABLE IF NOT EXISTS customer_links (token TEXT PRIMARY KEY, customer_id INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), last_opened_at TEXT);

CREATE TABLE IF NOT EXISTS weather_days (date TEXT PRIMARY KEY, precip_in REAL NOT NULL, precip_prob INTEGER, hi_f REAL, lo_f REAL, code INTEGER, simulated INTEGER NOT NULL DEFAULT 0, fetched_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS proposals (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'waiting', summary TEXT, moves_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS offer_sends (id INTEGER PRIMARY KEY AUTOINCREMENT, offer_key TEXT NOT NULL, year INTEGER NOT NULL, customer_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS equipment (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, hours REAL NOT NULL DEFAULT 0, service_every_hours REAL NOT NULL DEFAULT 50, last_service_hours REAL NOT NULL DEFAULT 0, notes TEXT);
CREATE TABLE IF NOT EXISTS inventory (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, unit TEXT NOT NULL, on_hand REAL NOT NULL DEFAULT 0, reorder_at REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS plant_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, property_id INTEGER NOT NULL, plant TEXT NOT NULL, location TEXT, planted_on TEXT, warranty_until TEXT);
CREATE TABLE IF NOT EXISTS referrals (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, referred_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS backups (id INTEGER PRIMARY KEY AUTOINCREMENT, r2_key TEXT NOT NULL, bytes INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
