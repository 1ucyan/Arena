// Арена on Cloudflare Workers. Scripts, styles and fonts are static assets from ./public; this
// Worker serves the page at its addresses (page.js), answers /api/*, keeps tournaments in the D1 database bound as DB, passes live updates through
// the TournamentLive Durable Object, serves the admin's API (admin.js) and clears expired
// sessions every night.
import {ROW_COLUMNS, json, jsonWithDoc, readDoc} from "./tournaments.js";
import {notify} from "./live.js";
import {page} from "./page.js";
import {admin, isAdmin} from "./admin.js";
import {
  BAD_KEY, CROSS_SITE, ONLY_ORGANIZER, TOURNAMENT_ID, clearedCookie, fromPage, grantOrganizer, grantSql,
  newOrganizerKey, normalizeKey, readSmallJson, sessionHash,
} from "./access.js";

export {TournamentLive} from "./live.js";

const NOT_FOUND = "Турнир не найден";
const ARCHIVED = "Турнир в архиве. Верните его из архива, чтобы вносить изменения.";
const CHANGED = "Турнир был изменён на другом устройстве. Откройте его заново.";
const BAD_DATA = "Проверьте данные";
const TOO_MANY = "Слишком много попыток подряд. Подождите минуту и повторите.";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) return await page(request, env, url) ?? env.ASSETS.fetch(request);
    try {
      return await api(request, env, ctx, url);
    } catch (error) {
      // Only the error text: request bodies and cookies, which may carry keys, are never logged.
      console.error("API error:", error instanceof Error ? error.message : "unknown");
      return json({error: "Ошибка сервера. Повторите попытку позже."}, 500);
    }
  },
  // Cron trigger (wrangler.jsonc): expired sessions and their grants go.
  async scheduled(event, env) {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM session_grants WHERE session_hash IN (SELECT session_hash FROM sessions WHERE expires_at <= ?)").bind(now),
      env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
      env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now),
    ]);
  },
};

/** The rate limiter's verdict for this caller; true without the binding (local runs). The IP
 *  address is only the limiter's counter key and is not stored or logged. */
async function allowed(limiter, request) {
  if (!limiter) return true;
  const {success} = await limiter.limit({key: request.headers.get("cf-connecting-ip") ?? "unknown"});
  return success;
}

async function api(request, env, ctx, url) {
  const db = env.DB;
  const parts = url.pathname.split("/").filter(Boolean), [, section, rawId, action, extra] = parts;
  if (section === "admin") return admin(request, env, ctx, parts.slice(2), allowed);
  const id = rawId?.toLowerCase(), method = request.method;
  const refuse = methods => json({error: "Метод не поддерживается"}, 405, {Allow: methods.join(", ")});

  if (section === "session" && id === undefined) {
    if (method === "POST") return signIn(request, env);
    if (method === "DELETE") return signOut(request, db);
    return refuse(["POST", "DELETE"]);
  }
  if (section !== "tournaments" || extra !== undefined) return json({error: "Не найдено"}, 404);
  if (id === undefined) return method === "POST" ? create(request, env) : refuse(["POST"]);
  if (!TOURNAMENT_ID.test(id)) return json({error: NOT_FOUND}, 404);
  if (action === "access") return method === "POST" ? newKey(request, db, id) : method === "GET" ? showKey(request, db, id) : refuse(["GET", "POST"]);
  if (action === "live") return live(request, env, id, url);
  if (action !== undefined) return json({error: "Не найдено"}, 404);
  if (method === "GET") return read(request, db, ctx, id, url);
  if (method === "PUT") return update(request, db, ctx, env, id);
  if (method === "PATCH") return archive(request, db, ctx, env, id);
  return refuse(["GET", "PUT", "PATCH"]);
}

// Creating a tournament needs no account. The answer carries the organizer code, and this
// browser becomes the organizer straight away.
async function create(request, env) {
  if (!fromPage(request)) return json({error: CROSS_SITE}, 403);
  if (!await allowed(env.CREATE_LIMIT, request)) return json({error: TOO_MANY}, 429);
  const data = await readDoc(request);
  if (!data) return json({error: "Некорректные данные турнира"}, 400);
  if ("error" in data) return json({error: data.error}, data.status);
  const db = env.DB, id = crypto.randomUUID(), key = newOrganizerKey(), now = Date.now();
  const grant = await grantOrganizer(db, request, id);
  await db.batch([
    db.prepare(`INSERT INTO tournaments (id, doc, organizer_code, created_at, updated_at, last_login_at, ${ROW_COLUMNS.join(", ")})
      VALUES (?, ?, ?, ?, ?, ?, ${ROW_COLUMNS.map(() => "?").join(", ")})`)
      .bind(id, data.doc, key, now, now, now, ...data.row),
    ...grant.statements,
  ]);
  return json({id, version: 1, role: "organizer", archived: false, key}, 201, {"Set-Cookie": grant.cookie});
}

// Anyone with the link may look; the answer tells the page which role the caller has. Pages
// that already show a version ask with ?seen=<version>.<role> and, while nothing has changed,
// get {unchanged:true} from the same single query, without the document. An organizer opening
// the tournament (not a poll) counts as the organizer's visit, unless it is the admin.
async function read(request, db, ctx, id, url) {
  const seen = url.searchParams.get("seen") ?? "", seenVersion = Number.parseInt(seen, 10);
  const row = await db.prepare(
    `SELECT version, archived, CASE WHEN version = ?1 THEN NULL ELSE doc END AS doc, ${grantSql(4, 2, 3)} AS organizer FROM tournaments WHERE id = ?4`,
  ).bind(Number.isSafeInteger(seenVersion) ? seenVersion : -1, await sessionHash(request), Date.now(), id).first();
  if (!row) return json({error: NOT_FOUND}, 404);
  const role = row.organizer ? "organizer" : "viewer";
  if (role === "organizer" && !seen) ctx.waitUntil(visited(request, db, id));
  if (seen === `${row.version}.${role}`) return json({unchanged: true});
  // The version is the one the page has, but its role has changed: it needs the document after all.
  const doc = row.doc ?? (await db.prepare("SELECT doc FROM tournaments WHERE id = ?").bind(id).first())?.doc;
  if (doc == null) return json({error: NOT_FOUND}, 404);
  return jsonWithDoc({id, version: row.version, role, archived: !!row.archived}, doc);
}

// Why a change was refused when it is the tournament, the role or the version; null leaves the
// caller's own reason (the archive, an unfinished tournament).
async function refusal(db, request, id, version) {
  const row = await db.prepare(`SELECT version, archived, ${grantSql(1, 2, 3)} AS organizer FROM tournaments WHERE id = ?1`)
    .bind(id, await sessionHash(request), Date.now()).first();
  if (!row) return json({error: NOT_FOUND}, 404);
  if (!row.organizer) return json({error: ONLY_ORGANIZER}, 403);
  if (version !== null && row.version !== version) return json({error: CHANGED}, 409);
  return null;
}

async function visited(request, db, id) {
  if (await isAdmin(request, db)) return;
  await db.prepare("UPDATE tournaments SET last_login_at = ? WHERE id = ?").bind(Date.now(), id).run();
}

// A change is one statement: it checks the organizer's session, the version and the archive.
// A change of the results (scores, courts, referees) also marks the time of the latest result.
async function update(request, db, ctx, env, id) {
  if (!fromPage(request)) return json({error: CROSS_SITE}, 403);
  const data = await readDoc(request);
  if (data && "error" in data) return json({error: data.error}, data.status);
  if (!data || !Number.isSafeInteger(data.version)) return json({error: BAD_DATA}, 400);
  const now = Date.now();
  const done = await db.prepare(`UPDATE tournaments SET doc = ?1, version = version + 1, updated_at = ?3,
    last_result_at = CASE WHEN json_extract(doc, '$.results') IS json_extract(?1, '$.results') THEN last_result_at ELSE ?3 END,
    ${ROW_COLUMNS.map((c, i) => c + " = ?" + (6 + i)).join(", ")}
    WHERE id = ?4 AND version = ?5 AND archived = 0 AND ${grantSql(4, 2, 3)}`)
    .bind(data.doc, await sessionHash(request), now, id, data.version, ...data.row).run();
  if (!done.meta.changes) return await refusal(db, request, id, data.version) ?? json({error: ARCHIVED}, 409);
  ctx.waitUntil(notify(env, id, data.version + 1));
  return json({id, version: data.version + 1});
}

// Moves the tournament to the archive or back. Only a finished tournament can be archived.
async function archive(request, db, ctx, env, id) {
  if (!fromPage(request)) return json({error: CROSS_SITE}, 403);
  const body = await readSmallJson(request);
  const flag = body?.archived, version = body?.version;
  if (typeof flag !== "boolean" || !Number.isSafeInteger(version)) return json({error: BAD_DATA}, 400);
  const now = Date.now();
  const done = await db.prepare(`UPDATE tournaments SET archived = ?1, version = version + 1, updated_at = ?3 WHERE id = ?4 AND version = ?5 AND (?1 = 0 OR json_extract(doc, '$.finished') = 1) AND ${grantSql(4, 2, 3)}`)
    .bind(flag ? 1 : 0, await sessionHash(request), now, id, version).run();
  if (!done.meta.changes) return await refusal(db, request, id, version) ?? json({error: "В архив можно перенести только завершённый турнир."}, 409);
  ctx.waitUntil(notify(env, id, version + 1));
  return json({id, version: version + 1, archived: flag});
}

// The organizer code, for the organizer only.
async function showKey(request, db, id) {
  const row = await db.prepare(`SELECT organizer_code FROM tournaments WHERE id = ?1 AND ${grantSql(1, 2, 3)}`)
    .bind(id, await sessionHash(request), Date.now()).first();
  if (!row) return await refusal(db, request, id, null) ?? json({error: ONLY_ORGANIZER}, 403);
  return json({key: row.organizer_code});
}

// Issues a new organizer code. The organizer uses this when the code may have leaked: the old
// code stops working and every other device loses organizer rights.
async function newKey(request, db, id) {
  if (!fromPage(request)) return json({error: CROSS_SITE}, 403);
  const session = await sessionHash(request), now = Date.now(), key = newOrganizerKey();
  const done = await db.prepare(`UPDATE tournaments SET organizer_code = ?1 WHERE id = ?4 AND ${grantSql(4, 2, 3)}`)
    .bind(key, session, now, id).run();
  if (!done.meta.changes) return await refusal(db, request, id, null) ?? json({error: ONLY_ORGANIZER}, 403);
  await db.prepare("DELETE FROM session_grants WHERE tournament_id = ? AND session_hash <> ?").bind(id, session).run();
  return json({key});
}

// The WebSocket of an open page. Only pages of this site may connect.
async function live(request, env, id, url) {
  if (request.headers.get("Upgrade") !== "websocket") return json({error: "Нужно WebSocket-подключение"}, 426);
  if (!env.LIVE) return json({error: "Не найдено"}, 404);
  const origin = request.headers.get("Origin");
  if (origin && new URL(origin).host !== url.host) return json({error: CROSS_SITE}, 403);
  if (!await env.DB.prepare("SELECT 1 FROM tournaments WHERE id = ?").bind(id).first()) return json({error: NOT_FOUND}, 404);
  return env.LIVE.get(env.LIVE.idFromName(id)).fetch(request);
}

const tournamentOf = body => typeof body?.id === "string" && TOURNAMENT_ID.test(body.id.toLowerCase()) ? body.id.toLowerCase() : null;

// Exchanges an organizer code for a session. The code alone finds its tournament (the main
// page's «Вход организатора»); an organizer link also names the tournament, which must match.
// The code arrives in the request body, never in a URL, so it does not end up in access logs;
// attempts are limited per minute.
async function signIn(request, env) {
  if (!fromPage(request)) return json({error: CROSS_SITE}, 403);
  if (!await allowed(env.SIGNIN_LIMIT, request)) return json({error: TOO_MANY}, 429);
  const db = env.DB, body = await readSmallJson(request);
  const named = tournamentOf(body), key = normalizeKey(body?.key);
  if (!key) return json({error: BAD_KEY}, 403);
  const row = await db.prepare("SELECT id FROM tournaments WHERE organizer_code = ?").bind(key).first();
  if (!row || (named && named !== row.id)) return json({error: BAD_KEY}, 403);
  const grant = await grantOrganizer(db, request, row.id);
  await db.batch([...grant.statements, db.prepare("UPDATE tournaments SET last_login_at = ? WHERE id = ?").bind(Date.now(), row.id)]);
  return json({id: row.id, role: "organizer"}, 200, {"Set-Cookie": grant.cookie});
}

// Signs this device out of one tournament; the session ends when it manages no tournament.
async function signOut(request, db) {
  if (!fromPage(request)) return json({error: CROSS_SITE}, 403);
  const id = tournamentOf(await readSmallJson(request));
  if (!id) return json({error: BAD_DATA}, 400);
  const session = await sessionHash(request);
  if (!session) return json({role: "viewer"}, 200, {"Set-Cookie": clearedCookie});
  const [, ended] = await db.batch([
    db.prepare("DELETE FROM session_grants WHERE session_hash = ? AND tournament_id = ?").bind(session, id),
    db.prepare("DELETE FROM sessions WHERE session_hash = ? AND NOT EXISTS (SELECT 1 FROM session_grants WHERE session_hash = ?)").bind(session, session),
  ]);
  return json({role: "viewer"}, 200, ended.meta.changes ? {"Set-Cookie": clearedCookie} : {});
}
