// Арена on an ordinary server: Node 22.13+ runs the Worker in src/ unchanged, with stand-ins
// for what Cloudflare gives it (wrangler.jsonc):
//   DB            → server/d1.js, a SQLite file (ARENA_DB);
//   ASSETS        → the files of public/;
//   LIVE          → WebSockets kept here (package «ws»), one room per tournament;
//   SIGNIN_LIMIT, CREATE_LIMIT → counters in memory, the same limits as in wrangler.jsonc;
//   cron 03:30 UTC → a timer calling the Worker's scheduled();
//   HTMLRewriter  → server/html-rewriter.js.
// It listens on 127.0.0.1 behind a proxy that gives it HTTPS (Caddy: deploy/Caddyfile); the
// visitor's address comes from X-Forwarded-For set by that proxy.
//
// Settings (environment, see deploy/arena.env.example): PORT (8787), HOST (127.0.0.1),
// ARENA_DB (./arena.db), ADMIN_LOGIN (admin), ADMIN_PASSWORD.
//
// npm run server              — run
// npm run server -- --migrate — only bring the database up to date with migrations/ and exit
import {registerHooks} from "node:module";
import {createServer, STATUS_CODES} from "node:http";
import {readFile, stat} from "node:fs/promises";
import {dirname, extname, join, resolve, sep} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {WebSocketServer} from "ws";
import {D1, migrate} from "./d1.js";
import {HTMLRewriter} from "./html-rewriter.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");

// src/live.js imports «cloudflare:workers»; on Node that name leads to a stand-in.
const shim = pathToFileURL(join(ROOT, "server", "cloudflare-workers.js")).href;
registerHooks({
  resolve: (specifier, context, next) => specifier === "cloudflare:workers" ? {url: shim, shortCircuit: true} : next(specifier, context),
});
globalThis.HTMLRewriter = HTMLRewriter;
const {default: worker} = await import("../src/worker.js");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const DB_PATH = resolve(process.env.ARENA_DB || join(ROOT, "arena.db"));
const MAX_REQUEST = 4 * 1024 * 1024;   // above public/shared.js MAX_BODY, which the Worker checks

const db = new D1(DB_PATH);
const applied = migrate(db, join(ROOT, "migrations"));
if (applied.length) console.log("Migrations applied:", applied.join(", "));
if (process.argv.includes("--migrate")) { db.close(); process.exit(0); }

// ---- Rate limits (wrangler.jsonc «ratelimits»): so many calls per key in a fixed window.
class Limiter {
  constructor(limit, seconds) { this.limit_ = limit; this.ms = seconds * 1000; this.windows = new Map(); }
  async limit({key}) {
    const now = Date.now(), w = this.windows.get(key);
    if (!w || now - w.start >= this.ms) { this.windows.set(key, {start: now, count: 1}); return {success: true}; }
    return {success: ++w.count <= this.limit_};
  }
  sweep() { const now = Date.now(); for (const [k, w] of this.windows) if (now - w.start >= this.ms) this.windows.delete(k); }
}
const limiters = [new Limiter(10, 60), new Limiter(20, 60)];
setInterval(() => limiters.forEach(l => l.sweep()), 60_000).unref();

// ---- Static files, as Cloudflare's assets serve them.
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};
/** The headers public/_headers gives every file («/*» block). */
async function readHeaders() {
  const headers = {};
  let all = false;
  for (const line of (await readFile(join(PUBLIC, "_headers"), "utf8").catch(() => "")).split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) { all = line.trim() === "/*"; continue; }
    const at = line.indexOf(":");
    if (all && at > 0) headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return headers;
}
const FILE_HEADERS = await readHeaders();

/** The file of public/ for a path, or null. Files starting with «_» or «.» are not served
 *  (Cloudflare keeps _headers to itself). */
async function assetFile(pathname) {
  let path;
  try { path = decodeURIComponent(pathname); } catch { return null; }
  if (path.endsWith("/")) path += "index.html";
  if (path.split("/").some(part => part.startsWith(".") || part.startsWith("_"))) return null;
  const file = resolve(PUBLIC, "." + path);
  if (!file.startsWith(PUBLIC + sep)) return null;
  const info = await stat(file).catch(() => null);
  return info?.isFile() ? {file, info} : null;
}

async function serveAsset(request) {
  const url = new URL(request.url);
  // Cloudflare's html_handling sends /index.html to /.
  if (url.pathname.endsWith("/index.html")) return new Response(null, {status: 307, headers: {Location: url.pathname.slice(0, -10) + url.search}});
  const found = await assetFile(url.pathname);
  if (!found) return new Response(null, {status: 404});
  const etag = `W/"${found.info.size.toString(36)}-${Math.floor(found.info.mtimeMs).toString(36)}"`;
  const headers = {...FILE_HEADERS, "Content-Type": TYPES[extname(found.file).toLowerCase()] ?? "application/octet-stream",
    "Cache-Control": "public, max-age=0, must-revalidate", ETag: etag};
  if (request.headers.get("if-none-match") === etag) return new Response(null, {status: 304, headers});
  return new Response(request.method === "HEAD" ? null : await readFile(found.file), {headers});
}

// ---- Live updates: the Worker's live() checks the request, then hands it to LIVE; here that
// answer only marks the request, and the upgrade handler below takes the socket into the room.
const rooms = new Map();
const LIVE_MARK = "x-arena-live-room";
const LIVE = {
  idFromName: name => name,
  get: room => ({
    async fetch(input, init) {
      const request = new Request(input, init);
      if (request.headers.get("Upgrade") === "websocket") return new Response(null, {status: 204, headers: {[LIVE_MARK]: room}});
      const {version} = await request.json();
      const message = JSON.stringify({version});
      for (const socket of rooms.get(room) ?? []) {
        try { socket.send(message); } catch { /* the page has gone */ }
      }
      return new Response(null, {status: 204});
    },
  }),
};

const env = {
  DB: db, ASSETS: {fetch: (input, init) => serveAsset(new Request(input, init))}, LIVE,
  SIGNIN_LIMIT: limiters[0], CREATE_LIMIT: limiters[1],
  ADMIN_LOGIN: process.env.ADMIN_LOGIN || "admin", ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || "",
};
const ctx = () => ({
  waitUntil: promise => Promise.resolve(promise).catch(error => console.error("Background task failed:", error instanceof Error ? error.message : "unknown")),
  passThroughOnException() {},
});

// ---- HTTP: Node's request → a Fetch Request for the Worker, and its Response back.
/** The visitor's address: the last X-Forwarded-For entry when the call comes from the proxy on
 *  this machine (Caddy writes it), otherwise the socket's own address. */
function clientIp(req) {
  const peer = req.socket.remoteAddress ?? "";
  const local = peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
  const forwarded = req.headers["x-forwarded-for"];
  if (local && forwarded) return String(forwarded).split(",").pop().trim();
  return peer;
}

function toRequest(req, body) {
  const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
  const proto = local && req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (name === "cf-connecting-ip" || value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
  }
  headers.set("cf-connecting-ip", clientIp(req));
  return new Request(`${proto}://${req.headers.host || "localhost"}${req.url}`, {
    method: req.method, headers, body: body && body.length ? body : undefined,
  });
}

function readBody(req) {
  return new Promise((done, fail) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_REQUEST) { fail(Object.assign(new Error("too large"), {status: 413})); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => done(Buffer.concat(chunks)));
    req.on("error", fail);
  });
}

async function handle(request) {
  const {pathname} = new URL(request.url);
  // wrangler.jsonc: «/» goes to the Worker first; other paths are files when public/ has them.
  if (pathname !== "/" && (request.method === "GET" || request.method === "HEAD") && !pathname.startsWith("/api/") && await assetFile(pathname))
    return serveAsset(request);
  return worker.fetch(request, env, ctx());
}

async function send(res, response, head) {
  const headers = {};
  for (const [name, value] of response.headers) if (name !== "set-cookie") headers[name] = value;
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers["set-cookie"] = cookies;
  const body = response.body && !head ? Buffer.from(await response.arrayBuffer()) : null;
  res.writeHead(response.status, headers);
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    const body = req.method === "GET" || req.method === "HEAD" ? null : await readBody(req);
    await send(res, await handle(toRequest(req, body)), req.method === "HEAD");
  } catch (error) {
    // Only the error text: bodies and cookies may carry keys.
    if (error?.status !== 413) console.error("Request failed:", error instanceof Error ? error.message : "unknown");
    if (!res.headersSent) res.writeHead(error?.status ?? 500, {"Content-Type": "text/plain; charset=utf-8"});
    res.end(error?.status === 413 ? "Слишком большой запрос" : "Ошибка сервера");
  }
});

const wss = new WebSocketServer({noServer: true, maxPayload: 1024});
server.on("upgrade", async (req, socket, head) => {
  socket.on("error", () => {});
  try {
    const response = await worker.fetch(toRequest(req, null), env, ctx());
    const room = response.headers.get(LIVE_MARK);
    if (!room) {
      const text = Buffer.from(await response.arrayBuffer());
      socket.end(`HTTP/1.1 ${response.status} ${STATUS_CODES[response.status] ?? ""}\r\nContent-Type: ${response.headers.get("content-type") ?? "text/plain"}\r\nContent-Length: ${text.length}\r\nConnection: close\r\n\r\n` + text);
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      if (!rooms.has(room)) rooms.set(room, new Set());
      rooms.get(room).add(ws);
      ws.alive = true;
      ws.on("pong", () => { ws.alive = true; });
      // The page's «ping» every 45 s (public/app.js), answered as the Durable Object does.
      ws.on("message", data => { ws.alive = true; if (String(data) === "ping") ws.send("pong"); });
      ws.on("close", () => {
        const members = rooms.get(room);
        members?.delete(ws);
        if (members?.size === 0) rooms.delete(room);
      });
      ws.on("error", () => ws.terminate());
    });
  } catch (error) {
    console.error("WebSocket failed:", error instanceof Error ? error.message : "unknown");
    socket.destroy();
  }
});
// Sockets whose page vanished without closing are dropped after two quiet minutes.
setInterval(() => {
  for (const members of rooms.values()) for (const ws of members) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 60_000).unref();

// ---- Cron (wrangler.jsonc «triggers»): every day at 03:30 UTC.
function nightly() {
  const now = new Date(), next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3, 30));
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  setTimeout(async () => {
    try { await worker.scheduled({cron: "30 3 * * *", scheduledTime: Date.now()}, env, ctx()); }
    catch (error) { console.error("Nightly cleanup failed:", error instanceof Error ? error.message : "unknown"); }
    nightly();
  }, next - now).unref();
}
nightly();

server.listen(PORT, HOST, () => console.log(`Арена: http://${HOST}:${PORT}, база ${DB_PATH}${env.ADMIN_PASSWORD ? "" : " (пароль админки не задан: ADMIN_PASSWORD)"}`));

function stop() {
  server.close();
  for (const members of rooms.values()) for (const ws of members) ws.close(1001, "");
  setTimeout(() => { db.close(); process.exit(0); }, 500).unref();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
