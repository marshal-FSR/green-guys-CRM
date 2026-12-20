/** Customer private links: /c/<token>. No password; the owner can revoke a link and make a new one. */
import { first, run } from "./db";
import { randomToken } from "./crypto";

export async function customerToken(db: D1Database, customerId: number): Promise<string> {
  const row = await first<{ token: string }>(db, "SELECT token FROM customer_links WHERE customer_id = ? AND revoked = 0 ORDER BY created_at DESC LIMIT 1", customerId);
  if (row) return row.token;
  const token = randomToken(24);
  await run(db, "INSERT INTO customer_links (token, customer_id) VALUES (?, ?)", token, customerId);
  return token;
}

export async function customerFromToken(db: D1Database, token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const row = await first<{ customer_id: number }>(db, "SELECT customer_id FROM customer_links WHERE token = ? AND revoked = 0", token);
  if (!row) return null;
  await run(db, "UPDATE customer_links SET last_opened_at = datetime('now') WHERE token = ?", token);
  return first<any>(db, "SELECT * FROM customers WHERE id = ?", row.customer_id);
}

export const origin = (url: string) => new URL(url).origin;
