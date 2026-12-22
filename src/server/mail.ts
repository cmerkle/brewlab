// Email (optional): password-reset links, invites and reminders people turned on, through the household's own SMTP server.
// Settings live in the secrets file (never in the database, exports or backups) or SMTP_* env
// vars, which win. The password is write-only. Nothing is ever sent unless an admin set this up.
import nodemailer from "nodemailer";
import fs from "node:fs";
import path from "node:path";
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

type Mail = { subject: string; text: string; html: string };
type Transport = { sendMail: (m: { from: string; to: string; subject: string; text: string; html: string; attachments: { filename: string; content: Buffer; cid: string; contentType: string }[] }) => Promise<unknown> };
let makeTransport = (c: SmtpConfig): Transport =>
  nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.security === "tls", requireTLS: c.security === "starttls", ignoreTLS: c.security === "none",
    auth: c.user ? { user: c.user, pass: c.pass ?? "" } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
/** Tests use a stand-in mail server. */
export const setMailTransport = (f: (c: SmtpConfig) => Transport) => { makeTransport = f; };

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Mail-safe HTML with the same content in plain text. User-supplied text is always escaped. */
export function emailTemplate(kind: "invite" | "reset" | "test" | "care", data: { name?: string; username?: string; link?: string; items?: string[] } = {}): Mail {
  const name = data.name || "there", username = data.username || "", link = data.link || "";
  const invite = kind === "invite", reset = kind === "reset", care = kind === "care", items = data.items ?? [];
  const subject = invite ? "You're invited to Brewlab" : reset ? "Reset your Brewlab password" : care ? "Gear care is due" : "Brewlab test email";
  const title = invite ? "Welcome to Brewlab" : reset ? "Reset your password" : care ? "Gear care is due" : "Email is working";
  const intro = invite ? `You've been added to your household's Brewlab. Choose a password to get started. Your username is ${username}.`
    : reset ? `Someone asked to reset the Brewlab password for ${username}. Use the link below to choose a new one.`
    : care ? "It's time for some maintenance:"
    : "Your Brewlab can send email. Invitations and password-reset links will arrive here too.";
  const detail = invite ? "This invitation works once and expires in 7 days." : reset ? "This link works once and expires in 1 hour. If you didn't request it, you can ignore this email." : care ? "You get this because email reminders are on for you in Settings → Notifications." : "You're all set to use email with your household.";
  const action = invite ? "Choose your password" : care ? "Open Gear" : "Reset your password";
  const text = `${kind === "test" ? "Hello" : `Hi ${name}`},\n\n${title}\n\n${intro}\n\n${care ? `${items.map((i) => `- ${i}`).join("\n")}\n\n` : ""}${kind === "test" ? "" : `${action}:\n${link}\n\n`}${detail}\n\nBrewlab\n`;
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f5f0ea;color:#29211c;font-family:Arial,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f0ea"><tr><td align="center" style="padding:32px 16px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e5d8ca;border-radius:16px"><tr><td style="padding:32px"><img src="cid:brewlab-wordmark" width="160" alt="Brewlab" style="display:block;width:160px;height:auto;border:0"><p style="margin:32px 0 8px;color:#84512f;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase">Your household</p><h1 style="margin:0 0 20px;font-size:26px;line-height:1.2;color:#29211c">${escapeHtml(title)}</h1><p style="font-size:16px;line-height:1.6;margin:0 0 16px">${kind === "test" ? "Hello" : `Hi ${escapeHtml(name)}`},</p><p style="font-size:16px;line-height:1.6;margin:0 0 24px">${escapeHtml(intro)}</p>${care ? `<ul style="margin:0 0 24px;padding-left:20px;font-size:16px;line-height:1.6">${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>` : ""}${kind === "test" ? "" : `<p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#8b4d25;color:#ffffff;text-decoration:none;font-weight:bold;border-radius:8px;padding:14px 20px">${escapeHtml(action)}</a></p><p style="font-size:13px;line-height:1.5;color:#66574d;overflow-wrap:anywhere">If the button doesn't work, copy this link:<br><a href="${escapeHtml(link)}" style="color:#75401f">${escapeHtml(link)}</a></p>`}<p style="font-size:14px;line-height:1.6;color:#66574d;margin:24px 0 0">${escapeHtml(detail)}</p></td></tr></table><p style="color:#66574d;font-size:12px;margin:20px 0 0">Sent by your household's Brewlab</p></td></tr></table></body></html>`;
  // Some mail apps honor dark-mode CSS; others recolor the background without touching images.
  // The light image has a white background baked in, keeping it legible in the latter too.
  const themed = html
    .replace("<html><body", `<html><head><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><style>@media (prefers-color-scheme:dark){.email-bg{background-color:#171412!important}.email-card{background-color:#27211d!important;border-color:#68584d!important}.email-card h1{color:#f2e9df!important}.email-card p,.email-card li,.email-footer{color:#e5d7ca!important}.email-link{color:#dda77c!important}.logo-light{display:none!important}.logo-dark{display:block!important;max-height:none!important;overflow:visible!important}}</style></head><body class="email-bg"`)
    .replace('<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f0ea">', '<table class="email-bg" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f5f0ea">')
    .replace('<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;', '<table class="email-card" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;')
    .replace('<img src="cid:brewlab-wordmark" width="160" alt="Brewlab" style="display:block;width:160px;height:auto;border:0">', '<img class="logo-light" src="cid:brewlab-wordmark" width="160" alt="Brewlab" style="display:block;width:160px;height:auto;border:0"><div class="logo-dark" style="display:none;max-height:0;overflow:hidden;mso-hide:all"><img src="cid:brewlab-wordmark-dark" width="160" alt="Brewlab" style="display:block;width:160px;height:auto;border:0"></div>')
    .replace('<p style="color:#66574d;font-size:12px;', '<p class="email-footer" style="color:#66574d;font-size:12px;')
    .replace('<a href="' + escapeHtml(link) + '" style="color:#75401f">', '<a class="email-link" href="' + escapeHtml(link) + '" style="color:#75401f">');
  return { subject, text, html: themed };
}

export async function sendMail(to: string, mail: Mail) {
  const c = smtpConfig().config;
  if (!c || !smtpOn()) throw new Error("Email isn't set up.");
  const logo = (name: string) => {
    const built = path.join(process.cwd(), "dist/public", name);
    return fs.readFileSync(fs.existsSync(built) ? built : path.join(process.cwd(), "src/web/public", name));
  };
  await makeTransport(c).sendMail({ from: c.from, to, ...mail, attachments: [
    { filename: "brewlab-wordmark.png", content: logo("email-wordmark.png"), cid: "brewlab-wordmark", contentType: "image/png" },
    { filename: "brewlab-wordmark-dark.png", content: logo("email-wordmark-dark.png"), cid: "brewlab-wordmark-dark", contentType: "image/png" },
  ] });
}

export const appLink = (path: string) => `${smtpConfig().config!.publicUrl}${path}`;

export const isEmail = (v: unknown): v is string => typeof v === "string" && v.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
