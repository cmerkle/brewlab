// Email (optional): password-reset links and invites, through the household's own SMTP server.
// Settings live in the secrets file (never in the database, exports or backups) or SMTP_* env
// vars, which win. The password is write-only. Nothing is ever sent unless an admin set this up.
import nodemailer from "nodemailer";
import { readSection, writeSection } from "./secrets.js";

export interface SmtpConfig {
  host: string;
  port: number;
  /** tls = implicit TLS (usually 465); starttls = upgrade (usually 587); none = plain (a LAN relay). */
  security: "tls" | "starttls" | "none";
  user: string | null;
  pass: string | null;
  /** The sender, like "Brewlab <brewlab@example.com>". */
  from: string;
  /** Brewlab's address as people open it — links in emails start with it. */
  publicUrl: string;
}

const env = (k: string) => (process.env[k]?.trim() ? process.env[k]!.trim() : null);

function fromEnv(): SmtpConfig | null {
  if (!env("SMTP_HOST")) return null;
  const security = (env("SMTP_SECURITY") ?? "starttls") as SmtpConfig["security"];
  return {
    host: env("SMTP_HOST")!, port: Number(env("SMTP_PORT")) || (security === "tls" ? 465 : 587),
    security: ["tls", "starttls", "none"].includes(security) ? security : "starttls",
    user: env("SMTP_USER"), pass: env("SMTP_PASS"), from: env("SMTP_FROM") ?? "", publicUrl: (env("PUBLIC_URL") ?? "").replace(/\/+$/, ""),
  };
}

export function smtpConfig(): { config: SmtpConfig | null; fromEnv: boolean } {
  const e = fromEnv();
  return e ? { config: e, fromEnv: true } : { config: readSection<SmtpConfig>("smtp"), fromEnv: false };
}
export const smtpOn = () => { const c = smtpConfig().config; return Boolean(c?.host && c.from && c.publicUrl); };

/** For the settings screen: never the password. */
export function smtpView() {
  const { config, fromEnv } = smtpConfig();
  return { smtp: config ? { ...config, pass: undefined, hasPassword: Boolean(config.pass) } : null, fromEnv };
}

const str = (v: unknown, max = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

export function saveSmtp(body: any): string | null {
  if (body == null) {
    writeSection("smtp", null);
    return null;
  }
  const prev = readSection<SmtpConfig>("smtp");
  const host = str(body.host, 255);
  if (!host || !/^[a-z0-9.-]+$/i.test(host)) return "Enter the mail server's host name, like smtp.example.com.";
  const security = ["tls", "starttls", "none"].includes(body.security) ? body.security : "starttls";
  const port = Number(body.port) || (security === "tls" ? 465 : 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "The port is a number from 1 to 65535.";
  const from = str(body.from, 300);
  if (!from || !/@/.test(from)) return "Enter the sender, like Brewlab <brewlab@example.com>.";
  const publicUrl = str(body.publicUrl)?.replace(/\/+$/, "") ?? null;
  try {
    if (!publicUrl || !["http:", "https:"].includes(new URL(publicUrl).protocol)) throw new Error();
  } catch {
    return "Enter Brewlab's address as people open it, like https://brewlab.example (links in emails start with it).";
  }
  const user = str(body.user, 300);
  writeSection("smtp", {
    host, port, security, user, from, publicUrl,
    pass: str(body.pass, 1000) ?? (user && prev?.user === user ? prev.pass : null),
  } satisfies SmtpConfig);
  return null;
}

type Transport = { sendMail: (m: { from: string; to: string; subject: string; text: string }) => Promise<unknown> };
let makeTransport = (c: SmtpConfig): Transport =>
  nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.security === "tls", requireTLS: c.security === "starttls", ignoreTLS: c.security === "none",
    auth: c.user ? { user: c.user, pass: c.pass ?? "" } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
/** Tests use a stand-in mail server. */
export const setMailTransport = (f: (c: SmtpConfig) => Transport) => { makeTransport = f; };

export async function sendMail(to: string, subject: string, text: string) {
  const c = smtpConfig().config;
  if (!c || !smtpOn()) throw new Error("Email isn't set up.");
  await makeTransport(c).sendMail({ from: c.from, to, subject, text });
}

export const appLink = (path: string) => `${smtpConfig().config!.publicUrl}${path}`;

export const isEmail = (v: unknown): v is string => typeof v === "string" && v.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
