// Organizer rights. Creating a tournament needs no account: the creator gets an organizer code,
// and a code is exchanged for an HTTP-only session cookie. The code is kept in the tournament's
// row (organizer_code), so the organizer can see it again; session tokens are kept only as
// SHA-256 hashes, and nothing in this file writes to the logs.
const COOKIE = "__Host-arena_session";
export const SESSION_TTL = 90 * 24 * 60 * 60 * 1000;
// Crockford base32 has no I, L, O or U, so a key read aloud or retyped by hand stays unambiguous.
const KEY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const KEY_FORMAT = /^[0-9A-HJKMNP-TV-Z]{12}$/;
const TOKEN_FORMAT = /^[\w-]{43}$/;
export const TOURNAMENT_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

export const ONLY_ORGANIZER = "Изменять турнир может только организатор. Войдите по ссылке или коду организатора.";
export const BAD_KEY = "Код организатора не подходит. Проверьте его или спросите у организатора: возможно, выпущен новый код.";
export const CROSS_SITE = "Запрос отклонён: он отправлен не со страницы турнира.";

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
export const hashKey = key => sha256("organizer-key\n" + key);
export const hashToken = token => sha256("session\n" + token);

/** 60 random bits written as 12 base32 characters: short enough to type from another device,
 *  and with ten tries a minute per address (SIGNIN_LIMIT) impossible to guess. */
export function newOrganizerKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => KEY_ALPHABET[byte & 31]).join("");
}

/** Accepts a key as people type it: any case, dashes or spaces, O for zero, I or L for one. */
export function normalizeKey(value) {
  if (typeof value !== "string" || value.length > 100) return null;
  const key = value.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return KEY_FORMAT.test(key) ? key : null;
}

/** Hash of the session token in the caller's cookie (the organizer's by default), unchecked;
 *  "" without one. */
export async function sessionHash(request, name = COOKIE) {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) {
      const token = part.slice(at + 1).trim();
      return TOKEN_FORMAT.test(token) ? hashToken(token) : "";
    }
  }
  return "";
}

/** SQL that is true when session ?S (a hash) is alive at ?N and manages tournament ?T. Callers
 *  substitute the parameter numbers. */
export const GRANT_SQL = "EXISTS (SELECT 1 FROM session_grants g JOIN sessions s USING (session_hash) WHERE g.tournament_id = ?T AND g.session_hash = ?S AND s.expires_at > ?N)";
export const grantSql = (t, s, n) => GRANT_SQL.replace("?T", "?" + t).replace("?S", "?" + s).replace("?N", "?" + n);

// __Host- keeps sibling subdomains from setting or reading the cookie; SameSite=Strict keeps
// other sites from sending it.
export const cookie = (value, maxAge, name = COOKIE) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
export const clearedCookie = cookie("", 0);

export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Statements that make the caller an organizer of the tournament, to run after its row exists,
 * and the cookie to send back. Every grant starts a new session and moves the caller's earlier
 * grants into it, so a session token planted before sign-in never gains rights.
 */
export async function grantOrganizer(db, request, tournamentId) {
  const now = Date.now(), token = randomToken(), hash = await hashToken(token), previous = await sessionHash(request);
  const statements = [db.prepare("INSERT INTO sessions (session_hash, expires_at) VALUES (?, ?)").bind(hash, now + SESSION_TTL)];
  if (previous) statements.push(
    db.prepare("INSERT INTO session_grants (session_hash, tournament_id) SELECT ?1, g.tournament_id FROM session_grants g JOIN sessions s USING (session_hash) WHERE g.session_hash = ?2 AND s.expires_at > ?3")
      .bind(hash, previous, now),
    db.prepare("DELETE FROM session_grants WHERE session_hash = ?").bind(previous),
    db.prepare("DELETE FROM sessions WHERE session_hash = ?").bind(previous),
  );
  statements.push(db.prepare("INSERT OR IGNORE INTO session_grants (session_hash, tournament_id) VALUES (?, ?)").bind(hash, tournamentId));
  return {statements, cookie: cookie(token, SESSION_TTL / 1000)};
}

/** Only the Arena page itself may change data. Browsers label each request with Sec-Fetch-Site. */
export const fromPage = request => (request.headers.get("sec-fetch-site") ?? "same-origin") === "same-origin";

export async function readSmallJson(request) {
  const raw = await request.text();
  if (raw.length > 2000) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
