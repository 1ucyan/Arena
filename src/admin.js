// The administrator: one login and password from the Worker's settings (ADMIN_LOGIN in
// wrangler.jsonc, ADMIN_PASSWORD as a secret: npx wrangler secret put ADMIN_PASSWORD). A correct
// pair gives this browser an admin session for 12 hours in its own HTTP-only cookie. The admin
// sees every tournament, can enter any of them as organizer and can delete them.
import "../public/shared.js";
import {fold, json} from "./tournaments.js";
import {notify} from "./live.js";
import {CROSS_SITE, TOURNAMENT_ID, cookie, fromPage, grantOrganizer, hashToken, randomToken, readSmallJson, sessionHash} from "./access.js";

export const ADMIN_COOKIE = "__Host-arena_admin";
const ADMIN_TTL = 12 * 60 * 60 * 1000;
const NOT_ADMIN = "Войдите в админку заново: сессия администратора закончилась.";
const NOT_SET = "Админка не настроена: задайте пароль командой npx wrangler secret put ADMIN_PASSWORD.";
const BAD_PASSWORD = "Неверный логин или пароль.";
const TOO_MANY = "Слишком много попыток подряд. Подождите минуту и повторите.";

const configured = env => typeof env.ADMIN_PASSWORD === "string" && env.ADMIN_PASSWORD.length > 0;

async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
/** Compares two strings in time that does not depend on where they differ. */
async function same(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** True when the caller has a live admin session. */
export async function isAdmin(request, db) {
  const hash = await sessionHash(request, ADMIN_COOKIE);
  if (!hash) return false;
  return !!await db.prepare("SELECT 1 FROM admin_sessions WHERE session_hash = ? AND expires_at > ?").bind(hash, Date.now()).first();
}

/** /api/admin/… */
export async function admin(request, env, ctx, parts, allowed) {
  const db = env.DB, method = request.method, [what, rawId, action, extra] = parts;
  const refuse = methods => json({error: "Метод не поддерживается"}, 405, {Allow: methods.join(", ")});
  if (method !== "GET" && !fromPage(request)) return json({error: CROSS_SITE}, 403);

  if (what === "session" && rawId === undefined) {
    if (method === "GET") return json({admin: await isAdmin(request, db), configured: configured(env)});
    if (method === "POST") return signIn(request, env, allowed);
    if (method === "DELETE") return signOut(request, db);
    return refuse(["GET", "POST", "DELETE"]);
  }
  if (what !== "tournaments" || extra !== undefined) return json({error: "Не найдено"}, 404);
  if (!await isAdmin(request, db)) return json({error: NOT_ADMIN}, 401);
  if (rawId === undefined) return method === "GET" ? list(db, new URL(request.url).searchParams) : method === "DELETE" ? removeMany(request, db, ctx, env) : refuse(["GET", "DELETE"]);
  const id = rawId.toLowerCase();
  if (!TOURNAMENT_ID.test(id)) return json({error: "Турнир не найден"}, 404);
  if (action === "organizer") return method === "POST" ? enter(request, db, id) : refuse(["POST"]);
  if (action !== undefined) return json({error: "Не найдено"}, 404);
  return method === "DELETE" ? remove(db, ctx, env, id) : refuse(["DELETE"]);
}

async function signIn(request, env, allowed) {
  if (!configured(env)) return json({error: NOT_SET}, 503);
  if (!await allowed(env.SIGNIN_LIMIT, request)) return json({error: TOO_MANY}, 429);
  const body = await readSmallJson(request);
  const login = typeof body?.login === "string" ? body.login.trim() : "", password = typeof body?.password === "string" ? body.password : "";
  // Both are always compared, so the answer takes as long for a wrong login as for a wrong password.
  const [loginOk, passwordOk] = await Promise.all([same(login, env.ADMIN_LOGIN || "admin"), same(password, env.ADMIN_PASSWORD)]);
  if (!loginOk || !passwordOk) return json({error: BAD_PASSWORD}, 403);
  const token = randomToken(), now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("INSERT INTO admin_sessions (session_hash, expires_at) VALUES (?, ?)").bind(await hashToken(token), now + ADMIN_TTL),
  ]);
  return json({admin: true}, 200, {"Set-Cookie": cookie(token, ADMIN_TTL / 1000, ADMIN_COOKIE)});
}

async function signOut(request, db) {
  const hash = await sessionHash(request, ADMIN_COOKIE);
  if (hash) await db.prepare("DELETE FROM admin_sessions WHERE session_hash = ?").bind(hash).run();
  return json({admin: false}, 200, {"Set-Cookie": cookie("", 0, ADMIN_COOKIE)});
}

// One page of the list. The page asks for the current and the finished tournaments separately
// (section), filtered by a part of the name (q), the format and the state, sorted by a column;
// each answer has its rows, how many match and how many tournaments there are in all. Rows hold
// the columns kept for this list (migrations/0003), never the documents.
//   ?section=current|done &q= &format= &state=live|finished|archived|idle &sort= &dir=1|-1 &offset= &limit=
export const IDLE_DAYS = 90;
const ACTIVITY = "max(created_at, updated_at, coalesce(last_login_at, 0), coalesce(last_result_at, 0))";
const quote = text => "'" + text.replace(/'/g, "''") + "'";
const FORMAT_LABEL = "CASE format " + Object.entries(globalThis.ArenaShared.FORMAT_LABELS).map(([k, v]) => `WHEN ${quote(k)} THEN ${quote(v)}`).join(" ") + " END";
const SORTS = {
  id: "id", name: "search", format: FORMAT_LABEL, created: "created_at", login: "last_login_at", result: "last_result_at",
  status: "CASE WHEN archived = 1 THEN 'В архиве' WHEN finished = 1 THEN 'Завершён' ELSE 'Идёт' END",
  progress: "CASE WHEN total > 0 THEN 1.0 * played / total END", activity: ACTIVITY,
};
const STATES = {
  live: "finished = 0 AND archived = 0", finished: "finished = 1 AND archived = 0", archived: "archived = 1",
  idle: `${ACTIVITY} < ?`,
};
const COLUMNS = `id, name, sport, format, date, date_end, players, finished, archived, created_at, updated_at, last_login_at,
  last_result_at, organizer_code, played, total, winner, ${ACTIVITY} AS activity`;
async function list(db, params) {
  const where = [params.get("section") === "done" ? "(finished = 1 OR archived = 1)" : "finished = 0 AND archived = 0"], binds = [];
  const q = fold(params.get("q")).slice(0, 150);
  if (q) { where.push("instr(search, ?) > 0"); binds.push(q); }
  const format = params.get("format");
  if (format && /^[a-zA-Z]{1,20}$/.test(format)) { where.push("format = ?"); binds.push(format); }
  const state = STATES[params.get("state")];
  if (state) { where.push(state); if (state.includes("?")) binds.push(Date.now() - IDLE_DAYS * 864e5); }
  const key = SORTS[params.get("sort")] ? params.get("sort") : "created", dir = params.get("dir") === "1" ? "ASC" : "DESC";
  const offset = Math.max(0, Math.min(1e6, Number.parseInt(params.get("offset"), 10) || 0));
  const limit = Math.max(1, Math.min(200, Number.parseInt(params.get("limit"), 10) || 50));
  const filter = where.join(" AND ");
  // A missing value goes last either way; equal values keep the newest first.
  const order = `(${SORTS[key]}) IS NULL, ${SORTS[key]} ${dir}, created_at DESC`;
  const [page, count, all] = await db.batch([
    db.prepare(`SELECT ${COLUMNS} FROM tournaments WHERE ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...binds, limit, offset),
    db.prepare(`SELECT count(*) AS n FROM tournaments WHERE ${filter}`).bind(...binds),
    db.prepare("SELECT count(*) AS n FROM tournaments"),
  ]);
  return json({
    tournaments: page.results.map(r => ({...r, finished: !!r.finished, archived: !!r.archived})),
    found: count.results[0].n, all: all.results[0].n, offset, limit, idleDays: IDLE_DAYS,
  });
}

// The admin's browser becomes an organizer of the tournament, as after signing in with its code.
async function enter(request, db, id) {
  if (!await db.prepare("SELECT 1 FROM tournaments WHERE id = ?").bind(id).first()) return json({error: "Турнир не найден"}, 404);
  const grant = await grantOrganizer(db, request, id);
  await db.batch(grant.statements);
  return json({id, role: "organizer"}, 200, {"Set-Cookie": grant.cookie});
}

// Deletes several tournaments at once (abandoned ones, picked in the list). Body: {ids:[…]}.
const MAX_BULK = 200;
async function removeMany(request, db, ctx, env) {
  const raw = await request.text();
  let ids = null;
  try { ids = raw.length <= 20000 ? JSON.parse(raw)?.ids : null; } catch { /* malformed */ }
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_BULK || !ids.every(id => typeof id === "string" && TOURNAMENT_ID.test(id.toLowerCase())))
    return json({error: "Проверьте список турниров (до " + MAX_BULK + " за раз)."}, 400);
  const list = JSON.stringify([...new Set(ids.map(id => id.toLowerCase()))]);
  const [, done] = await db.batch([
    db.prepare("DELETE FROM session_grants WHERE tournament_id IN (SELECT value FROM json_each(?))").bind(list),
    db.prepare("DELETE FROM tournaments WHERE id IN (SELECT value FROM json_each(?))").bind(list),
  ]);
  for (const id of JSON.parse(list)) ctx.waitUntil(notify(env, id, 0));
  return json({deleted: done.meta.changes});
}

async function remove(db, ctx, env, id) {
  const [, done] = await db.batch([
    db.prepare("DELETE FROM session_grants WHERE tournament_id = ?").bind(id),
    db.prepare("DELETE FROM tournaments WHERE id = ?").bind(id),
  ]);
  if (!done.meta.changes) return json({error: "Турнир не найден"}, 404);
  // Open pages of the tournament ask for it again and learn that it is gone.
  ctx.waitUntil(notify(env, id, 0));
  return json({deleted: id});
}
