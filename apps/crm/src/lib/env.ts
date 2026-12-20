/** What the Worker is given by Cloudflare: the database, the file bucket, settings and secrets (secrets are never in the repo). */
export type Env = {
  DB: D1Database;
  FILES: R2Bucket;
  DEMO_MODE?: string;
  OWNER_EMAIL?: string;
  OWNER_PASSWORD?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  TWILIO_SID?: string;
  TWILIO_TOKEN?: string;
  TWILIO_FROM?: string;
  GOOGLE_ROUTES_KEY?: string;
  /** Turns on Ask Claude. A Cloudflare secret, never in the repo. */
  ANTHROPIC_API_KEY?: string;
  /** The CRM's web address, for links in messages sent by the nightly jobs. */
  PUBLIC_URL?: string;
};

export type Vars = {
  features: Record<string, boolean>;
  labels: Record<string, string>;
  settings: import("./settings").AllSettings;
  owner: boolean;
  /** A crew member's id when a staff login is signed in (they only see /crew). */
  staffId: number | null;
  /** Customer page language: "es" when the Spanish feature is on and the customer prefers Spanish. */
  lang: string;
  demo: boolean;
  path: string;
};

export type AppEnv = { Bindings: Env; Variables: Vars };
export const isDemo = (env: Env) => (env.DEMO_MODE ?? "on") !== "off";
