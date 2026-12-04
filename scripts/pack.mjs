// Builds the two archives of Арена from the files under version control:
//   Arena-Cloudflare.zip    the whole project (arena-cloudflare/), with the database id replaced by
//                           a placeholder: npx wrangler d1 create arena gives one's own;
//   Arena-GitHub-Pages.zip  the page alone (arena-github-pages/), for any static hosting. Without
//                           the Worker the page has no <meta name="arena-server"> and keeps
//                           tournaments in the browser by itself, so the files are the same.
// and Arena-Cloudflare-инструкция.md, a copy of README.md.
// Run: npm run pack [-- <folder>]   (the folder defaults to dist/)
import {execFileSync} from "node:child_process";
import {mkdirSync, readFileSync, writeFileSync, copyFileSync} from "node:fs";
import {join, resolve} from "node:path";
import {crc32, deflateRawSync} from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, process.argv[2] ?? "dist");
const files = execFileSync("git", ["ls-files", "-z"], {cwd: root, encoding: "utf8"}).split("\0").filter(Boolean);

/** A ZIP archive of [name, bytes] pairs; names are UTF-8. */
function zip(entries) {
  const local = [], central = [];
  let offset = 0;
  // 1 January 2026, 00:00: every entry gets the same date, so equal files give equal archives.
  const time = 0, date = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const [name, data] of entries) {
    const path = Buffer.from(name, "utf8"), packed = deflateRawSync(data, {level: 9});
    const store = packed.length >= data.length, body = store ? data : packed, crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(store ? 0 : 8, 8); head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(body.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(path.length, 26);
    local.push(head, path, body);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(store ? 0 : 8, 10); entry.writeUInt16LE(time, 12); entry.writeUInt16LE(date, 14);
    entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(body.length, 20); entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(path.length, 28); entry.writeUInt32LE(offset, 42);
    central.push(entry, path);
    offset += 30 + path.length + body.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

const read = file => readFileSync(join(root, file));
const project = files.filter(f => !f.startsWith(".github/")).map(f => {
  let data = read(f);
  if (f === "wrangler.jsonc") data = Buffer.from(data.toString("utf8").replace(/("database_id":\s*")[^"]+"/, (_, head) => head + "00000000-0000-0000-0000-000000000000\""));
  return ["arena-cloudflare/" + f, data];
});
const pages = files.filter(f => f.startsWith("public/") && f !== "public/_headers").map(f => ["arena-github-pages/" + f.slice("public/".length), read(f)]);

mkdirSync(out, {recursive: true});
writeFileSync(join(out, "Arena-Cloudflare.zip"), zip(project));
writeFileSync(join(out, "Arena-GitHub-Pages.zip"), zip(pages));
copyFileSync(join(root, "README.md"), join(out, "Arena-Cloudflare-инструкция.md"));
console.log(`${out}: Arena-Cloudflare.zip (${project.length} files), Arena-GitHub-Pages.zip (${pages.length} files), Arena-Cloudflare-инструкция.md`);
