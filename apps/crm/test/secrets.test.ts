import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// Secrets never go in the repo. This fails if anything key- or password-like is committed (or staged).
const root = execSync("git rev-parse --show-toplevel", { encoding: "utf8" }).trim();
const files = execSync("git ls-files -co --exclude-standard", { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean)
  .filter((f) => !/\.(woff2|png|jpg|jpeg|gif|pdf|b64\.txt)$/.test(f) && !f.includes("node_modules/") && !f.endsWith("package-lock.json") && !f.includes("/vendor/"));

const PATTERNS: [string, RegExp][] = [
  ["Stripe secret key", /\b[sr]k_(live|test)_[A-Za-z0-9]{16,}/],
  ["Stripe webhook secret", /\bwhsec_[A-Za-z0-9]{20,}/],
  ["Resend key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/],
  ["Twilio account or key", /\b(AC|SK)[0-9a-f]{32}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Cloudflare API token", /\bCLOUDFLARE_API_TOKEN\s*[=:]\s*["']?(?!placeholder)[A-Za-z0-9_-]{30,}/],
  ["AWS key", /\bAKIA[0-9A-Z]{16}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ["Private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Password value", /\b(OWNER_PASSWORD|password|passwd|secret)\b\s*[=:]\s*["'][^"'\s${}]{8,}["']/i],
];

describe("no secrets in the repo", () => {
  it("checks a real list of files", () => {
    expect(files.length).toBeGreaterThan(20);
  });
  it(".dev.vars and other secret files are ignored, not committed", () => {
    const tracked = execSync("git ls-files", { cwd: root, encoding: "utf8" }).split("\n");
    expect(tracked.filter((f) => /(^|\/)\.dev\.vars|\.env($|\.)|credentials\.json$/.test(f))).toEqual([]);
    const gi = readFileSync(join(root, ".gitignore"), "utf8");
    for (const p of [".dev.vars", "node_modules", ".wrangler"]) expect(gi).toContain(p);
  });
  it("no file contains anything key- or password-like", () => {
    const hits: string[] = [];
    for (const f of files) {
      const path = join(root, f);
      if (!existsSync(path)) continue;
      const text = readFileSync(path, "utf8");
      for (const [name, re] of PATTERNS) if (re.test(text)) hits.push(`${f}: ${name}`);
    }
    expect(hits).toEqual([]);
  });
  it("the scanner itself catches a planted key", () => {
    const fake = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");
    expect(PATTERNS.some(([, re]) => re.test(`const k = "${fake}"`))).toBe(true);
    const planted = "OWNER_PASSWORD" + ' = "' + "Tr0ub4dor&3xyz" + '"';
    expect(PATTERNS.some(([, re]) => re.test(planted))).toBe(true);
  });
});
