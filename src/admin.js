// The administrator: one login and password from the Worker's settings (ADMIN_LOGIN in
// wrangler.jsonc, ADMIN_PASSWORD as a secret: npx wrangler secret put ADMIN_PASSWORD). A correct
// pair gives this browser an admin session for 12 hours in its own HTTP-only cookie. The admin
// sees every tournament, can enter any of them as organizer and can delete them.
import {json} from "./tournaments.js";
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
  if (rawId === undefined) return method === "GET" ? list(db) : method === "DELETE" ? removeMany(request, db, ctx, env) : refuse(["GET", "DELETE"]);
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

// A line per tournament: fields read from the document by SQLite, the activity times, the
// organizer code (the admin can pass it on to an organizer who lost it) and the document itself,
// from which the page works out the progress and the winner with the same engine as the
// tournament page. The document stays text here and is parsed by the page.
async function list(db) {
  const {results} = await db.prepare(`SELECT id, json_extract(doc, '$.name') AS name, json_extract(doc, '$.sport') AS sport,
    json_extract(doc, '$.format') AS format, json_extract(doc, '$.date') AS date, json_extract(doc, '$.dateEnd') AS date_end, json_array_length(doc, '$.players') AS players,
    json_extract(doc, '$.finished') AS finished, archived, created_at, updated_at, last_login_at, last_result_at, organizer_code, doc
    FROM tournaments ORDER BY created_at DESC`).all();
  return json({tournaments: results.map(r => ({...r, finished: !!r.finished, archived: !!r.archived}))});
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
