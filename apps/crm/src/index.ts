/**
 * Green Guys CRM: one Cloudflare Worker. Web pages for the owner (one login), private customer pages (a link, no password),
 * and nightly jobs (weather check, monthly invoices, backups).
 */
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv, Env } from "./lib/env";
import { isDemo } from "./lib/env";
import { isOn, ownerOf } from "./lib/features";
import { isSignedIn } from "./lib/auth";
import { loadFeatures, loadLabels, loadSettings, DEFAULTS } from "./lib/settings";
import { plainPage } from "./ui/layout";
import { html } from "./ui/html";
import { coreRoutes } from "./routes/core";
import { customerRoutes } from "./routes/customers";
import { propertyRoutes } from "./routes/properties";
import { priceBookRoutes } from "./routes/pricebook";
import { quoteRoutes } from "./routes/quotes";
import { portalRoutes } from "./routes/portal";
import { signingRoutes } from "./routes/signing";
import { moneyRoutes } from "./routes/money";
import { visitRoutes } from "./routes/visits";
import { scheduleRoutes } from "./routes/schedule";
import { planRoutes } from "./routes/plans";
import { salesRoutes } from "./routes/sales";
import { messageRoutes } from "./routes/messages";
import { reportRoutes } from "./routes/reports";
import { jobRoutes } from "./routes/jobs";
import { settingsRoutes } from "./routes/settings";
import { extraRoutes } from "./routes/extras";
import { nightly } from "./lib/nightly";

export const app = new Hono<AppEnv>();

app.use("*", secureHeaders({ xFrameOptions: "SAMEORIGIN", referrerPolicy: "strict-origin-when-cross-origin", crossOriginResourcePolicy: false, crossOriginOpenerPolicy: false }));

/** Paths anyone can open without the owner login. Customer pages are protected by their private link instead. */
const PUBLIC = [/^\/login(\/.*)?$/, /^\/static\//, /^\/robots\.txt$/, /^\/sw\.js$/, /^\/manifest\.webmanifest$/, /^\/c\//, /^\/request(\/.*)?$/, /^\/verify\//, /^\/stripe\/webhook$/, /^\/health$/, /^\/brand\/logo$/, /^\/photo\//];

app.use("*", async (c, next) => {
  const path = c.req.path;
  c.set("path", path);
  c.set("demo", isDemo(c.env));
  if (/^\/(static\/|robots\.txt$|sw\.js$|health$)/.test(path)) {
    c.set("settings", DEFAULTS); c.set("features", {}); c.set("labels", {}); c.set("owner", false);
    return next();
  }
  const [settings, features, labels] = await Promise.all([loadSettings(c.env.DB), loadFeatures(c.env.DB), loadLabels(c.env.DB)]);
  c.set("settings", settings); c.set("features", features); c.set("labels", labels);
  const owner = await isSignedIn(c);
  c.set("owner", owner);

  // Feature switch: a page that belongs to a switched-off feature is gone (data is kept).
  const f = ownerOf(path);
  if (f && !isOn(f.key, features)) {
    c.status(404);
    return plainPage(c, "Turned off", html`<div class="card"><h1>This is turned off</h1><p>${f.name} is switched off.${owner ? html` Turn it on in <a href="/settings/features">Features</a>.` : ""}</p></div>`);
  }
  if (!owner && !PUBLIC.some((re) => re.test(path))) {
    if (c.req.method === "GET") return c.redirect(`/login?next=${encodeURIComponent(path + (new URL(c.req.url).search || ""))}`);
    return c.text("Please sign in", 401);
  }
  await next();
  c.header("X-Robots-Tag", "noindex, nofollow");
});

coreRoutes(app);
customerRoutes(app);
propertyRoutes(app);
priceBookRoutes(app);
quoteRoutes(app);
signingRoutes(app);
portalRoutes(app);
moneyRoutes(app);
visitRoutes(app);
scheduleRoutes(app);
planRoutes(app);
salesRoutes(app);
messageRoutes(app);
reportRoutes(app);
jobRoutes(app);
settingsRoutes(app);
extraRoutes(app);

app.notFound((c) => { c.status(404); return plainPage(c, "Not found", html`<div class="card"><h1>Page not found</h1><p><a href="/">Go to Today</a></p></div>`); });
app.onError((err, c) => {
  console.error(err);
  c.status(500);
  return plainPage(c, "Something went wrong", html`<div class="card"><h1>Something went wrong</h1><p>Nothing was lost. Go back and try again.</p><p class="muted">${String(err?.message ?? err).slice(0, 300)}</p><p><a href="/">Go to Today</a></p></div>`);
});

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(nightly(env, new Date(event.scheduledTime)));
  },
};
