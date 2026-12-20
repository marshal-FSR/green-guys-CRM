/** One owner login. The password is a Cloudflare secret (OWNER_PASSWORD), never in the repo. Sessions live in the database. */
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv } from "./env";
import { first, run, val } from "./db";
import { randomToken, sha256Hex, safeEqual } from "./crypto";

const COOKIE = "gg_s";
export const REMEMBER_DAYS = 90;
export const SHORT_HOURS = 12;

/** Who is signed in on this browser: the owner, a crew member (staff login), or nobody. */
export async function whoIsSignedIn(c: Context<AppEnv>): Promise<{ owner: boolean; staffId: number | null }> {
  const t = getCookie(c, COOKIE);
  if (!t) return { owner: false, staffId: null };
  const row = await first<{ expires_at: number; staff_id: number | null }>(c.env.DB, "SELECT expires_at, staff_id FROM sessions WHERE token_hash = ?", await sha256Hex(t));
  if (!row || row.expires_at <= Date.now()) return { owner: false, staffId: null };
  return row.staff_id ? { owner: false, staffId: row.staff_id } : { owner: true, staffId: null };
}
export const isSignedIn = async (c: Context<AppEnv>) => (await whoIsSignedIn(c)).owner;

export async function startSession(c: Context<AppEnv>, remember: boolean, staffId: number | null = null) {
  const token = randomToken(40);
  const ms = remember ? REMEMBER_DAYS * 86_400_000 : SHORT_HOURS * 3_600_000;
  await run(c.env.DB, "INSERT INTO sessions (token_hash, expires_at, created_at, device, staff_id) VALUES (?,?,?,?,?)", await sha256Hex(token), Date.now() + ms, Date.now(), (c.req.header("user-agent") ?? "").slice(0, 200), staffId);
  setCookie(c, COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", path: "/", maxAge: Math.floor(ms / 1000) });
}

export async function endSession(c: Context<AppEnv>) {
  const t = getCookie(c, COOKIE);
  if (t) await run(c.env.DB, "DELETE FROM sessions WHERE token_hash = ?", await sha256Hex(t));
  deleteCookie(c, COOKIE, { path: "/" });
}

/** Checks email and password against the secrets. Constant-time so guessing by timing doesn't work. */
export function checkPassword(env: AppEnv["Bindings"], email: string, password: string): boolean {
  const wantEmail = (env.OWNER_EMAIL ?? "owner@greenguys.example").trim().toLowerCase();
  const wantPw = env.OWNER_PASSWORD ?? "";
  if (!wantPw) return false; // no password set = nobody gets in
  const okEmail = safeEqual(email.trim().toLowerCase().padEnd(80), wantEmail.padEnd(80));
  const okPw = safeEqual(password.padEnd(128), wantPw.padEnd(128));
  return okEmail && okPw;
}

/** More than 10 wrong tries in 15 minutes locks the door for a while. */
export async function tooManyTries(db: D1Database): Promise<boolean> {
  const n = await val<number>(db, "SELECT COUNT(*) FROM audit_log WHERE action = 'login_failed' AND at > datetime('now', '-15 minutes')");
  return n > 10;
}

/** Crew passwords are stored only as a slow salted hash (PBKDF2, 100,000 rounds), never as the password itself. */
export async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 100_000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A crew member's email and password, or null. */
export async function checkStaff(db: D1Database, email: string, password: string): Promise<number | null> {
  const s = await first<{ id: number; pass_hash: string; salt: string }>(db, "SELECT id, pass_hash, salt FROM staff WHERE email = ? AND active = 1", email.trim().toLowerCase());
  if (!s) return null;
  return safeEqual(await hashPassword(password, s.salt), s.pass_hash) ? s.id : null;
}
