// The part of Cloudflare D1's API that src/ uses, over a local SQLite file (node:sqlite, built
// into Node 22.13+). D1 is SQLite too, so the schema, the SQL and the data are the same; numbered
// parameters (?1, ?2) work as in D1. Calls return promises, as D1's do.
import {DatabaseSync} from "node:sqlite";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

// D1 refuses booleans and undefined; SQLite here would too. Booleans become 0/1 as D1 stores them.
const value = v => v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v;
const plain = row => row && {...row};
const READS = /^\s*(?:SELECT|WITH|PRAGMA|VALUES)\b|\bRETURNING\b/i;

class Statement {
  constructor(d1, sql, params = []) { this.d1 = d1; this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.d1, this.sql, params.map(value)); }
  get prepared() { return this.d1.statement(this.sql); }
  async first(column) {
    const row = this.prepared.get(...this.params);
    if (!row) return null;
    return column === undefined ? plain(row) : row[column] ?? null;
  }
  async all() { return this.allSync(); }
  async run() { return this.runSync(); }
  async raw() { return this.prepared.all(...this.params).map(row => Object.values(row)); }
  allSync() {
    const results = this.prepared.all(...this.params).map(plain);
    return {success: true, results, meta: {changes: 0, last_row_id: 0, rows_read: results.length}};
  }
  runSync() {
    const {changes, lastInsertRowid} = this.prepared.run(...this.params);
    return {success: true, results: [], meta: {changes: Number(changes), last_row_id: Number(lastInsertRowid)}};
  }
  /** What D1's batch() gives for this statement: rows for reads, changes for writes. */
  batchSync() { return READS.test(this.sql) ? this.allSync() : this.runSync(); }
}

export class D1 {
  constructor(path) {
    this.db = new DatabaseSync(path);
    // D1 enforces foreign keys (the cascades in migrations/ rely on it). WAL lets the nightly
    // backup read while the site writes.
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.cache = new Map();
  }
  statement(sql) {
    let s = this.cache.get(sql);
    if (!s) { s = this.db.prepare(sql); this.cache.set(sql, s); }
    return s;
  }
  prepare(sql) { return new Statement(this, sql); }
  /** All statements in one transaction, as D1 runs a batch. */
  async batch(statements) { return this.transaction(() => statements.map(s => s.batchSync())); }
  async exec(sql) { this.db.exec(sql); return {count: 0, duration: 0}; }
  transaction(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  close() { this.db.close(); }
}

/**
 * Applies the files of migrations/ that the database has not had yet, keeping the list in the
 * same table wrangler uses (d1_migrations), so a dump of the D1 database imports with its list
 * and only newer files run. Returns the names applied.
 */
export function migrate(d1, dir) {
  d1.db.exec(`CREATE TABLE IF NOT EXISTS d1_migrations(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`);
  const done = new Set(d1.db.prepare("SELECT name FROM d1_migrations").all().map(r => r.name));
  const applied = [];
  for (const name of readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    const sql = readFileSync(join(dir, name), "utf8");
    d1.transaction(() => {
      d1.db.exec(sql);
      d1.db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(name);
    });
    applied.push(name);
  }
  return applied;
}
