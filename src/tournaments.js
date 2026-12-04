// Tournament documents: the JSON answer helper and the check of a document's shape.
// The shape is the one public/engine.js writes (version 2); see the comment at its top.

export const json = (value, status = 200, headers = {}) =>
  Response.json(value, {status, headers: {"Cache-Control": "no-store", ...headers}});
/** A JSON answer built around a document already stored as text, so it is not parsed again. */
export const jsonWithDoc = (fields, doc) =>
  new Response(JSON.stringify(fields).slice(0, -1) + ',"doc":' + doc + "}",
    {headers: {"Content-Type": "application/json", "Cache-Control": "no-store"}});

// The page checks the same limit before saving (public/app.js, MAX_SIZE).
const MAX_BODY = 1200000;
const TOO_LARGE = "Турнир слишком большой для сохранения на сервере. Уменьшите число участников или выберите другой формат.";
const FORMATS = ["single", "double", "round", "roundFinal", "groups"];
const TIEBREAK = ["diff", "h2h", "for", "wins"];
// The most participants of each format, as in public/engine.js (maxPlayers).
const MAX_PLAYERS = {single: 512, double: 256, round: 64, roundFinal: 64, groups: 512};
// Meeting keys: phase letter, group, round and the pair, e.g. «L2.3.4-9» (engine.js, pair()).
const RESULT_KEY = /^[LKDFT]\d{0,6}\.\d{1,4}\.(\d{1,3})-(\d{1,3})$/;
const DOC_FIELDS = new Set(["v", "name", "sport", "date", "dateEnd", "referee", "format", "points", "allowDraw", "tiebreak", "finalReset", "players", "seed", "seeds", "results", "finished"]);
const RESULT_FIELDS = new Set(["s", "w", "d", "at", "live", "c", "r"]);

const int = v => Number.isSafeInteger(v);
const isObject = v => !!v && typeof v === "object" && !Array.isArray(v);
const text = (max, min = 0) => v => typeof v === "string" && v.length >= min && v.length <= max;
const goals = v => int(v) && v >= 0 && v <= 1e9;
const pair = v => Array.isArray(v) && v.length === 2 && v.every(goals);
const optional = (v, check) => v === undefined || check(v);
const only = (object, fields) => Object.keys(object).every(k => fields.has(k));

/** Every field the page reads must have the shape engine.js writes, so a shared link cannot
 *  carry markup or odd values to other viewers, and nothing else is stored. */
export function validDoc(d) {
  if (!isObject(d) || d.v !== 2 || !only(d, DOC_FIELDS)) return false;
  if (!text(150, 1)(d.name) || !d.name.trim() || !text(100, 1)(d.sport) || !text(150)(d.referee)) return false;
  const day = v => v === "" || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));
  if (!day(d.date)) return false;
  // The last day: both dates set or both empty (older documents have none).
  if (!optional(d.dateEnd, v => day(v) && (v === "") === (d.date === "") && v >= d.date)) return false;
  if (!FORMATS.includes(d.format) || typeof d.allowDraw !== "boolean" || typeof d.finished !== "boolean") return false;
  if (d.format === "double" ? typeof d.finalReset !== "boolean" : d.finalReset !== undefined) return false;
  const p = d.points;
  if (!isObject(p) || !only(p, new Set(["win", "draw", "loss"])) || ![p.win, p.draw, p.loss].every(v => int(v) && Math.abs(v) <= 1000)) return false;
  if (!Array.isArray(d.tiebreak) || !d.tiebreak.every(k => TIEBREAK.includes(k)) || new Set(d.tiebreak).size !== d.tiebreak.length) return false;
  const n = d.players?.length;
  if (!Array.isArray(d.players) || n < 2 || n > MAX_PLAYERS[d.format] || !d.players.every(text(150, 1))) return false;
  if (!Array.isArray(d.seed) || d.seed.length !== n || !d.seed.every(v => int(v) && v >= 0 && v < n) || new Set(d.seed).size !== n) return false;
  if (!optional(d.seeds, v => [2, 4, 8].includes(v) && 2 * v <= n)) return false;
  if (!isObject(d.results)) return false;
  const player = v => int(v) && v >= 0 && v < n;
  return Object.entries(d.results).every(([key, r]) => {
    const m = RESULT_KEY.exec(key);
    if (!m || !player(+m[1]) || !player(+m[2]) || +m[1] >= +m[2]) return false;
    return isObject(r) && Object.keys(r).length > 0 && only(r, RESULT_FIELDS) &&
      optional(r.s, pair) && optional(r.live, pair) && !(r.s && r.live) &&
      optional(r.w, v => v === +m[1] || v === +m[2]) && (r.w === undefined || (r.s && r.s[0] === r.s[1])) &&
      optional(r.d, v => Array.isArray(v) && v.length <= 100 && v.every(goals)) && (r.d === undefined || d.allowDraw) &&
      optional(r.at, v => int(v) && v >= 0) && optional(r.c, text(30, 1)) && optional(r.r, text(150, 1)) &&
      !(r.s && r.s[0] === r.s[1] && !d.allowDraw);
  });
}

/** null: malformed request; {error,status}: a refusal to show; otherwise the document as text. */
export async function readDoc(request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return {error: TOO_LARGE, status: 413};
  try {
    const body = JSON.parse(raw);
    return validDoc(body?.doc) ? {doc: JSON.stringify(body.doc), version: body.version} : null;
  } catch { return null; }
}
