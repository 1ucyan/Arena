// A small stand-in for Cloudflare's HTMLRewriter with just what src/page.js uses: selectors
// «tag», «tag[attr]» and «tag[attr="value"]»; on an element getAttribute, setAttribute, prepend,
// append and setInnerContent. It works on the whole page as text, which suits public/index.html
// (a few kilobytes, no nested <head> or <title>).
const escapeText = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = s => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const ATTR = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const SELECTOR = /^([a-z][a-z0-9-]*)(?:\[([a-z-]+)(?:="([^"]*)")?\])?$/i;

function parseAttrs(text) {
  const attrs = [];
  for (const m of text.matchAll(ATTR)) attrs.push([m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? null]);
  return attrs;
}

function rewrite(html, selector, handler) {
  const sel = SELECTOR.exec(selector);
  if (!sel) throw new Error("HTMLRewriter stand-in: unsupported selector " + selector);
  const [, tag, attrName, attrValue] = sel;
  const start = new RegExp(`<${tag}\\b([^>]*?)(/?)>`, "gi");
  const lower = html.toLowerCase(), edits = [];
  for (const m of html.matchAll(start)) {
    const attrs = parseAttrs(m[1]);
    const found = attrName && attrs.find(([n]) => n === attrName.toLowerCase());
    if (attrName && (!found || (attrValue !== undefined && found[1] !== attrValue))) continue;
    let before = "", after = "", inner = null, changed = false;
    const element = {
      tagName: tag.toLowerCase(),
      getAttribute: name => attrs.find(([n]) => n === name.toLowerCase())?.[1] ?? null,
      hasAttribute: name => attrs.some(([n]) => n === name.toLowerCase()),
      setAttribute(name, v) {
        const a = attrs.find(([n]) => n === name.toLowerCase());
        if (a) a[1] = String(v); else attrs.push([name.toLowerCase(), String(v)]);
        changed = true;
      },
      prepend(content, options) { before = (options?.html ? content : escapeText(content)) + before; },
      append(content, options) { after += options?.html ? content : escapeText(content); },
      setInnerContent(content, options) { inner = options?.html ? content : escapeText(content); },
    };
    handler.element?.(element);
    const openEnd = m.index + m[0].length;
    const open = changed
      ? `<${m[0].slice(1, 1 + tag.length)}${attrs.map(([n, v]) => v === null ? " " + n : ` ${n}="${escapeAttr(v)}"`).join("")}${m[2] ? " /" : ""}>`
      : m[0];
    edits.push({from: m.index, to: openEnd, text: open + before});
    if (inner !== null || after) {
      const close = lower.indexOf(`</${tag.toLowerCase()}`, openEnd);
      if (close < 0) continue;
      if (inner !== null) edits.push({from: openEnd, to: close, text: inner + after});
      else edits.push({from: close, to: close, text: after});
    }
  }
  for (const e of edits.sort((a, b) => b.from - a.from || b.to - a.to)) html = html.slice(0, e.from) + e.text + html.slice(e.to);
  return html;
}

export class HTMLRewriter {
  constructor() { this.handlers = []; }
  on(selector, handler) { this.handlers.push([selector, handler]); return this; }
  transform(response) {
    const handlers = this.handlers;
    const body = new ReadableStream({
      async start(controller) {
        let html = await response.text();
        for (const [selector, handler] of handlers) html = rewrite(html, selector, handler);
        controller.enqueue(new TextEncoder().encode(html));
        controller.close();
      },
    });
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response(body, {status: response.status, statusText: response.statusText, headers});
  }
}
