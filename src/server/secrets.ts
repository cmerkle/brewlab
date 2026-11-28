// AI provider credentials entered in the app (More → Settings → AI provider).
// Kept in a separate file on the data volume — NOT in the database — so they never appear in
// the JSON export or the nightly database backups. The key is write-only: no API returns it.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./db.js";

export const SECRETS_FILE = process.env.SECRETS_FILE || path.join(DATA_DIR, "secrets.json");

export interface AiSecrets {
  provider: string;
  apiKey: string | null;
  model: string | null;
  baseUrl: string | null;
}

function readAll(): Record<string, unknown> {
  try {
    const j = JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8"));
    return j && typeof j === "object" ? j : {};
  } catch {
    return {};
  }
}

/** One section of the file ("ai", "sso"); null removes it. The file goes when it's empty. */
export function writeSection(key: string, value: unknown) {
  const all = readAll();
  if (value == null) delete all[key];
  else all[key] = value;
  if (!Object.keys(all).length) {
    fs.rmSync(SECRETS_FILE, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(SECRETS_FILE), { recursive: true });
  const tmp = `${SECRETS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, SECRETS_FILE);
}
export const readSection = <T>(key: string): T | null => (readAll()[key] as T) ?? null;

export const readSecrets = (): AiSecrets | null => readSection<AiSecrets>("ai");
export const writeSecrets = (ai: AiSecrets | null) => writeSection("ai", ai);
