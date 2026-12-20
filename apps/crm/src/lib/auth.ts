/** One owner login. The password is a Cloudflare secret (OWNER_PASSWORD), never in the repo. Sessions live in the database. */
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv } from "./env";
import { first, run, val } from "./db";
import { randomToken, sha256Hex, safeEqual } from "./crypto";

const COOKIE = "gg_s";
export const REMEMBER_DAYS = 90;
export const SHORT_HOURS = 12;

export async function isSignedIn(c: Context<AppEnv>): Promise<boolean> {
  const t = getCookie(c, COOKIE);
  if (!t) return false;
  const row = await first<{ expires_at: number }>(c.env.DB, "SELECT expires_at FROM sessions WHERE token_hash = ?", await sha256Hex(t));
  return !!row && row.expires_at > Date.now();
}

export async function startSession(c: Context<AppEnv>, remember: boolean) {
  const token = randomToken(40);
  const ms = remember ? REMEMBER_DAYS * 86_400_000 : SHORT_HOURS * 3_600_000;
  await run(c.env.DB, "INSERT INTO sessions (token_hash, expires_at, created_at, device) VALUES (?,?,?,?)", await sha256Hex(token), Date.now() + ms, Date.now(), (c.req.header("user-agent") ?? "").slice(0, 200));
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
