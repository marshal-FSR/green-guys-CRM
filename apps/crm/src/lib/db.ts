/** Small helpers around D1 so queries read plainly. */
export type Row = Record<string, any>;

export async function all<T = Row>(db: D1Database, sql: string, ...params: unknown[]): Promise<T[]> {
  const r = await db.prepare(sql).bind(...params.map(clean)).all<T>();
  return r.results ?? [];
}
export async function first<T = Row>(db: D1Database, sql: string, ...params: unknown[]): Promise<T | null> {
  return (await db.prepare(sql).bind(...params.map(clean)).first<T>()) ?? null;
}
export async function run(db: D1Database, sql: string, ...params: unknown[]) {
  const r = await db.prepare(sql).bind(...params.map(clean)).run();
  return { id: Number(r.meta.last_row_id), changes: Number(r.meta.changes) };
}
export async function val<T = number>(db: D1Database, sql: string, ...params: unknown[]): Promise<T> {
  const r = await first<Row>(db, sql, ...params);
  return (r ? Object.values(r)[0] : null) as T;
}
/** D1 can't bind undefined or booleans. */
const clean = (v: unknown) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);

/** Writes a line to the audit log (also feeds every record's timeline). */
export async function audit(db: D1Database, action: string, o: { customerId?: number | null; entity?: string; entityId?: string | number; detail?: string; who?: string } = {}) {
  await run(db, "INSERT INTO audit_log (who, customer_id, entity, entity_id, action, detail) VALUES (?,?,?,?,?,?)",
    o.who ?? "owner", o.customerId ?? null, o.entity ?? null, o.entityId != null ? String(o.entityId) : null, action, o.detail ?? null);
}
