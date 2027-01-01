// A stand-in for Fellow's cloud service (tests point FELLOW_API_URL at it): one account, its Aidens (one unless a test
// adds more), profiles kept in memory, and brew.links that read back the profile as it was shared. Fictional data only.
// Tests can make listing profiles fail (`listStatus`) or wait (`holdList`), and sharing fail (`shareStatus`) or wait (`holdShare`: a promise the share answers after).
import http from "node:http";

export async function startFellowStub({ email = "pat@example.com", password = "correct horse", device = "Kitchen Aiden", port = 0 } = {}) {
  const state = { tokens: new Set(), profiles: new Map(), shares: new Map(), requests: [], machine: [], nextProfile: 0, nextShare: 1, expireTokens: false, shareLink: null, shareStatus: null, holdShare: null, sharedRaw: new Map(), devices: [{ id: "dev-1", displayName: device }] };
  const send = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    const url = new URL(req.url, "http://stub");
    const p = url.pathname.replace(/^\/v1/, "");
    state.requests.push({ method: req.method, path: p, auth: req.headers.authorization ?? null, ua: req.headers["user-agent"] ?? null, body });
    if (req.method === "POST" && p === "/auth/login") {
      if (body?.email !== email || body?.password !== password) return send(res, 401, { message: "Invalid credentials" });
      const token = `tok-${state.tokens.size + 1}`;
      state.tokens.add(token);
      return send(res, 200, { accessToken: token, refreshToken: "r" });
    }
    const shared = /^\/shared\/([A-Za-z0-9]+)$/.exec(p);
    if (req.method === "GET" && shared) {
      if (state.sharedRaw.has(shared[1])) return send(res, 200, state.sharedRaw.get(shared[1]));
      const s = state.shares.get(shared[1]);
      return s ? send(res, 200, { ...s, id: "p9", createdAt: "2026-01-01T00:00:00Z", sharedFrom: "someone", isDefaultProfile: false }) : send(res, 404, { message: "Not found" });
    }
    const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
    if (!state.tokens.has(token) || state.expireTokens) { state.expireTokens = false; state.tokens.delete(token); return send(res, 401, { message: "Unauthorized" }); }
    if (req.method === "GET" && p === "/devices") {
      if (state.holdDevices) await state.holdDevices();
      return send(res, 200, state.devices);
    }
    const m = /^\/devices\/([^/]+)\/profiles(?:\/([^/]+))?(\/share)?$/.exec(p);
    if (!m || !state.devices.some((d) => d.id === m[1])) return send(res, 404, { message: "No route" });
    const [, , pid, share] = m;
    // What the machine lists: your own, then whatever a test puts there (Fellow's own and its Drops: `machine`, can't be written to).
    if (req.method === "GET" && !pid && state.holdList) await state.holdList();
    if (req.method === "GET" && !pid && state.listStatus) return send(res, state.listStatus, { message: "List failed" });
    if (req.method === "GET" && !pid) return send(res, 200, [...[...state.profiles].map(([id, p]) => ({ folder: "Custom", isDefaultProfile: false, ...p, id })), ...state.machine]);
    if (state.machine.some((x) => x.id === pid) && (req.method === "PATCH" || req.method === "DELETE")) return send(res, 403, { message: "Not yours" });
    // Names are unique on an Aiden, whoever's they are (`sameNames`: a test about something else).
    if (!state.sameNames && (req.method === "PATCH" || (req.method === "POST" && !pid)) && !share && [...[...state.profiles].map(([id, p]) => ({ ...p, id })), ...state.machine].some((x) => x.id !== pid && x.title === body?.title)) return send(res, 400, { message: `A profile with the name "${body.title}" already exists` });
    if (req.method === "POST" && !pid) {
      if ("id" in (body ?? {})) return send(res, 400, { message: "id not allowed" });
      const id = `p${state.nextProfile++}`;
      state.profiles.set(id, body);
      if (state.dropCreateResponse) { state.dropCreateResponse = false; req.socket.destroy(); return; }
      return send(res, 200, { ...body, id });
    }
    if (!state.profiles.has(pid)) return send(res, 404, { message: "No such profile" });
    if (req.method === "DELETE" && !share) { if (state.holdDelete) await state.holdDelete(); if (state.deleteStatus) return send(res, state.deleteStatus, { message: "Delete failed" }); state.profiles.delete(pid); return send(res, 200, {}); }
    if (req.method === "PATCH" && !share) { state.profiles.set(pid, body); return send(res, 200, { ...body, id: pid }); }
    if (req.method === "POST" && share) {
      if (state.holdShare) await state.holdShare;
      if (state.shareStatus) return send(res, state.shareStatus, { message: "Share failed" });
      const sid = `s${state.nextShare++}x`;
      state.shares.set(sid, { ...state.profiles.get(pid) });
      return send(res, 200, { link: state.shareLink ?? `https://brew.link/p/${sid}` });
    }
    send(res, 405, { message: "Method not allowed" });
  });
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, state, close: () => new Promise((ok) => server.close(ok)) };
}
