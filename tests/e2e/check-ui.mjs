// The visual check for every UI change: `npm run check:ui` (after `npm run build`). Starts throwaway servers with demo data, runs the layout
// audit with its spacing rules on every page, tab, dialog and form in parallel, and puts full-length pictures of them all, every ⓘ and fold open,
// on sheets in .ui-check/ to look at. Exits 1 on any finding.
//   --page <regex>   only these screens (names in layout-audit.mjs), while working on one
//   --view <regex>   other sizes than the five usual ones (VIEWPORTS in layout-audit.mjs); --all: every size
//   --light          in the light theme (a finding is a finding in both; colours are for the eye)
//   --same-css <f>   for tidying styles.css: only checks that every screen looks exactly as with <f>, the stylesheet built before (dist/public/assets/index-*.css);
//                    with months of made-up brews in it, or without them (--bare: a few dialogs look for the demo's own brews)
//   --verify         runs nothing: fails unless the last full run passed on exactly the UI as it is now
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, "../.."), out = path.join(root, ".ui-check");
const args = process.argv.slice(2), has = (a) => args.includes(a), val = (a) => (has(a) ? args[args.indexOf(a) + 1] : null);
const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath ?? f.path, f.name)).sort();
// The Duo's outer screen is 466 wide, but its status column leaves pages about 393: the 6.1" size stands for that.
/** What the screens are made of: a change to any of it needs a new check. */
const ui = () => { const h = createHash("sha256"); for (const f of [...files(path.join(root, "src/web")), ...files(path.join(root, "src/shared")), ...["layout-audit.mjs", "spacing.mjs"].map((f) => path.join(here, f))]) h.update(path.relative(root, f)).update(fs.readFileSync(f)); return h.digest("hex"); };
const stamp = path.join(out, "passed.json");
if (has("--verify")) {
  const last = fs.existsSync(stamp) ? JSON.parse(fs.readFileSync(stamp, "utf8")) : null;
  if (last?.ui === ui()) { console.log(`Checked: ${last.screens} screens passed on this UI (${last.at}).`); process.exit(0); }
  console.log("The UI changed since it was last checked. Run `npm run build && npm run check:ui`, then look at the sheets in .ui-check/."); process.exit(1);
}
const built = path.join(root, "dist/server.js"), newest = Math.max(...[...files(path.join(root, "src"))].map((f) => fs.statSync(f).mtimeMs));
if (!fs.existsSync(built) || fs.statSync(built).mtimeMs < newest) { console.log("The build is older than the source: run `npm run build` first."); process.exit(1); }

const same = val("--same-css"), page = val("--page"), view = val("--view"), usual = ["Duo outer portrait", "^iPhone \\(6.1.*portrait", "Split View portrait", "iPhone SE portrait", "Duo inner landscape", "Desktop"];
const sizes = has("--all") ? ["iPhone", "Duo outer", "Duo inner (portrait|landscape)", "Split View", "Large foldable", "Desktop"] : view ? [view] : page ? usual.slice(0, 3) : usual;
const PARTS = 5, jobs = [];
for (const s of sizes) { if (page) jobs.push({ view: s, part: "" }); else { for (let i = 1; i <= PARTS; i++) jobs.push({ view: s, part: `${i}/${PARTS}` }); jobs.push({ view: s, part: "auth" }); } }
if (!page && !same) jobs.push({ view: "", part: "fold" });
// One browser and server each: about a gigabyte.
const free = Number(/MemAvailable:\s+(\d+)/.exec(fs.existsSync("/proc/meminfo") ? fs.readFileSync("/proc/meminfo", "utf8") : "")?.[1] ?? os.freemem() / 1024) / 1024 / 1024;
const lanes = Math.max(1, Math.min(jobs.length, os.cpus().length, 6, Math.floor(free)));

const kept = fs.existsSync(stamp) ? fs.readFileSync(stamp) : null; // looking at a few screens doesn't undo a full check
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, "screens"), { recursive: true }); if (kept && (page || view || same)) fs.writeFileSync(stamp, kept);
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const servers = new Set(); process.on("exit", () => servers.forEach((s) => s.kill())); for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(1));
async function run(job, n) {
  const port = await freePort(), data = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-ui-")), base = `http://127.0.0.1:${port}`;
  const server = spawn("node", ["dist/server.js"], { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), DATA_DIR: data, DISABLE_CRON: "1" } }); servers.add(server);
  let log = "", died = null; server.stdout.on("data", (d) => (log += d)); server.stderr.on("data", (d) => (log += d)); server.on("exit", (code, sig) => (died = `The app stopped by itself (${sig ?? code}):\n${log.slice(-3000)}`));
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
    for (const step of ["demo", "complete"]) { const r = await fetch(`${base}/api/setup/${step}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); if (!r.ok) throw new Error(`setup ${step}: ${r.status}`); }
    // Months of brews, so every chart has something to draw.
    if (same && !has("--bare")) await new Promise((ok, no) => spawn("node", ["screenshot-data.mjs"], { cwd: here, env: { ...process.env, BASE: base }, stdio: "ignore" }).on("close", (c) => (c ? no(new Error("the brewing history couldn't be added")) : ok())));
    const child = spawn("node", ["layout-audit.mjs"], { cwd: here, env: { ...process.env, BASE: base, ONLY: job.view, PART: job.part, PAGE_ONLY: page ?? "", THEME: has("--light") ? "light" : "", SPACING: path.join(out, `${n}.jsonl`), SHOTS: path.join(out, "screens"), ...(same ? { CSS_SAME: path.resolve(same), CSS_TURN: String(n * 5) } : {}) } });
    let text = ""; child.stdout.on("data", (d) => { text += d; if (same) fs.appendFileSync(path.join(out, "so-far.txt"), d); }); child.stderr.on("data", (d) => (text += d));
    const code = await new Promise((r) => child.on("close", r));
    return { ...job, code, text: died ? `✗ ${died}\n${text}` : text, screens: Number(/Audited (\d+)/.exec(text)?.[1] ?? 0) };
  } finally { server.kill(); servers.delete(server); fs.rmSync(data, { recursive: true, force: true }); }
}
const checked = ui(), t0 = Date.now(), done = [], queue = jobs.map((j, i) => [j, i]);
await Promise.all(Array.from({ length: lanes }, async () => { for (let q; (q = queue.shift()); ) { const r = await run(...q).catch((e) => ({ ...q[0], code: 1, text: String(e), screens: 0 })); done.push(r); console.log(`${r.code ? "✗" : "✓"} ${r.view || "live fold"} ${r.part} (${r.screens} screens)`); } }));
const bad = done.filter((r) => r.code), report = bad.map((r) => (/✗[\s\S]*/.exec(r.text)?.[0] ?? r.text).trim()).join("\n\n");
fs.writeFileSync(path.join(out, "report.txt"), report || "No findings.\n");

// Sheets: each screen cut into columns, side by side, small enough to read whole.
const shots = files(path.join(out, "screens")).filter((f) => path.basename(f).startsWith("open--")), byView = Map.groupBy ? Map.groupBy(shots, (f) => path.basename(f).split("--")[1]) : shots.reduce((m, f) => { const k = path.basename(f).split("--")[1]; m.set(k, [...(m.get(k) ?? []), f]); return m; }, new Map());
const browser = await chromium.launch(), H = 1100, W = 1900; let sheets = 0; const index = [];
for (const [v, list] of byView) {
  const cols = list.flatMap((f) => { const b = fs.readFileSync(f), w = b.readUInt32BE(16), h = b.readUInt32BE(20), name = path.basename(f, ".png").split("--").slice(2).join(" ").replaceAll("_", " "); return Array.from({ length: Math.min(6, Math.ceil(h / H)) }, (_, i) => ({ f, w, h: Math.min(H, h - i * H), y: i * H, name })); });
  const per = Math.max(1, Math.floor(W / (cols[0].w + 8)));
  for (let i = 0; i < cols.length; i += per) {
    const p = await browser.newPage({ viewport: { width: per * (cols[0].w + 8), height: H + 18 } }), file = path.join(out, "sheet.html");
    fs.writeFileSync(file, `<body style="margin:0;background:#506;display:flex;gap:8px;font:12px sans-serif;color:#fff">${cols.slice(i, i + per).map((c) => `<div>${c.name}<div style="width:${c.w}px;height:${c.h}px;background:url('screens/${encodeURIComponent(path.basename(c.f))}') 0 -${c.y}px"></div></div>`).join("")}`);
    await p.goto(`file://${file}`); await p.screenshot({ path: path.join(out, `${v}-${String(i / per).padStart(2, "0")}.png`) }); await p.close(); sheets++;
    index.push(`${v}-${String(i / per).padStart(2, "0")}.png  ${[...new Set(cols.slice(i, i + per).map((c) => c.name))].join(" · ")}`);
  }
}
await browser.close(); fs.rmSync(path.join(out, "sheet.html"), { force: true });
fs.writeFileSync(path.join(out, "index.txt"), `${index.join("\n")}\n`);
const screens = done.reduce((n, r) => n + r.screens, 0);
if (report) console.log(`\n${report}`);
console.log(`\n${bad.length ? "✗ Findings above (also .ui-check/report.txt)" : "✓ No findings"}: ${screens} screens in ${Math.round((Date.now() - t0) / 1000)} s. Now look at the ${sheets} sheets in .ui-check/ (index.txt says what's on each).`);
if (!bad.length && !page && !view && !same) fs.writeFileSync(stamp, JSON.stringify({ ui: checked, screens, at: new Date().toISOString() }));
process.exit(bad.length ? 1 : 0);
