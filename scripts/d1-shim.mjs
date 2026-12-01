// Minimal D1-compatible wrapper over Node's built-in SQLite, for local demo and tests.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

export function createD1(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  const stats = { queries: 0 };
  const statement = (sql, args = []) => {
    const exec = (mode) => { stats.queries++; return db.prepare(sql)[mode](...args); };
    return {
      bind: (...a) => statement(sql, a),
      first: async () => exec('get') ?? null,
      all: async () => ({ results: exec('all') }),
      run: async () => ({ meta: { changes: Number(exec('run').changes) } }),
      _run: () => ({ meta: { changes: Number(exec('run').changes) } }),
    };
  };
  return {
    stats,
    prepare: (sql) => statement(sql),
    async batch(list) { // atomic, like D1
      db.exec('BEGIN');
      try { const out = list.map((s) => s._run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    migrate() {
      db.exec('CREATE TABLE IF NOT EXISTS _local_migrations (name TEXT PRIMARY KEY)');
      const dir = new URL('../apps/api/migrations/', import.meta.url);
      for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
        if (db.prepare('SELECT 1 FROM _local_migrations WHERE name=?').get(name)) continue;
        db.exec(readFileSync(new URL(name, dir), 'utf8'));
        db.prepare('INSERT INTO _local_migrations VALUES (?)').run(name);
      }
      return this;
    },
  };
}
