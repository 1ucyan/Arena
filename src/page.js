// The page at its addresses: /, /mine, /admin, /admin/enter/<id> and /t|tv|grid|protocol/<id>.
// Each is public/index.html with three changes:
//   · <meta name="arena-server">, by which the page knows it has a server (without it, opened
//     from a folder or a static host, it keeps tournaments in the browser: core.js, localMode);
//   · scripts, styles and the icon from the site's root, since the address may be /t/<id>;
//   · for a tournament, its name, sport, format and dates in the title, the description and the
//     Open Graph tags, so a link shared in a messenger or found by a search engine shows them.
import "../public/shared.js";

const ROUTE = /^\/(?:|mine|admin|admin\/enter\/[\da-f-]{36}|(t|tv|grid|protocol)\/([\da-f-]{36}))\/?$/i;
const SITE = "Арена — спортивные турниры";
const DESCRIPTION = "Создание спортивных турниров, жеребьёвка, турнирные сетки и результаты матчей.";
const SCREEN = {tv: "Табло", grid: "Табло-сетка", protocol: "Протокол"};

// The same headers as public/_headers gives the static files.
export const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-cache",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const day = d => d ? d.slice(8, 10) + "." + d.slice(5, 7) + "." + d.slice(0, 4) : "";
const period = (start, end) => !start ? "" : !end || end === start ? day(start) : day(start) + " – " + day(end);
const plural = (n, one, few, many) => { const a = n % 10, b = n % 100; return n + " " + (a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many); };

/** The page for an address of the site, or null when the address is not one of its pages. */
export async function page(request, env, url) {
  const match = ROUTE.exec(url.pathname);
  if (!match || (request.method !== "GET" && request.method !== "HEAD")) return null;
  const index = await env.ASSETS.fetch(new URL("/", url));
  if (!index.ok) return index;
  let info = null;
  if (match[2]) {
    // Without the database the page still opens, with the site's own title.
    const row = await env.DB.prepare("SELECT name, sport, format, date, date_end, players, winner FROM tournaments WHERE id = ?")
      .bind(match[2].toLowerCase()).first().catch(() => null);
    if (row) {
      const screen = SCREEN[match[1].toLowerCase()];
      const facts = [row.sport, globalThis.ArenaShared.FORMAT_LABELS[row.format], period(row.date, row.date_end),
        row.players && plural(row.players, "участник", "участника", "участников"), row.winner && "Победитель: " + row.winner].filter(Boolean);
      info = {title: (screen ? screen + " · " : "") + row.name + " — Арена", name: row.name, description: facts.join(" · ")};
    }
  }
  const absolute = value => value && !/^([a-z][\w+.-]*:|\/|#)/i.test(value) ? "/" + value : value;
  let rewriter = new HTMLRewriter()
    .on("head", {element(head) { head.prepend('<meta name="arena-server" content="1">', {html: true}); }})
    .on("link[href]", {element(el) { el.setAttribute("href", absolute(el.getAttribute("href"))); }})
    .on("script[src]", {element(el) { el.setAttribute("src", absolute(el.getAttribute("src"))); }});
  const canonical = url.origin + url.pathname;
  const tags = {
    "og:site_name": "Арена", "og:type": "website", "og:locale": "ru_RU", "og:url": canonical,
    "og:title": info ? info.name : SITE, "og:description": info ? info.description : DESCRIPTION,
    "twitter:card": "summary",
  };
  rewriter = rewriter.on("head", {element(head) {
    head.append(`<link rel="canonical" href="${escape(canonical)}">`, {html: true});
    for (const [property, content] of Object.entries(tags))
      head.append(`<meta ${property.startsWith("twitter:") ? "name" : "property"}="${property}" content="${escape(content)}">`, {html: true});
  }});
  if (info) rewriter = rewriter
    .on("title", {element(el) { el.setInnerContent(info.title); }})
    .on('meta[name="description"]', {element(el) { el.setAttribute("content", info.description); }});
  return rewriter.transform(new Response(index.body, {status: 200, headers: PAGE_HEADERS}));
}

const escape = text => String(text).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
