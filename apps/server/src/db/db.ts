import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface QueryResult<T> {
  rows: T[];
  affectedRows?: number;
}

/** Thin SQL interface implemented by node-postgres (production) and PGlite (dev/test). */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  transaction<T>(fn: (tx: Pick<Db, 'query'>) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export const DB = Symbol('DB');

export async function createDb(opts: { url?: string; pgliteDir?: string; memory?: boolean }): Promise<Db> {
  if (opts.url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: opts.url, max: 20 });
    return {
      async query(sql, params) {
        const r = await pool.query(sql, params as unknown[]);
        return { rows: r.rows, affectedRows: r.rowCount ?? 0 };
      },
      async transaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const out = await fn({
            async query(sql, params) {
              const r = await client.query(sql, params as unknown[]);
              return { rows: r.rows, affectedRows: r.rowCount ?? 0 };
            },
          });
          await client.query('COMMIT');
          return out;
        } catch (e) {
          await client.query('ROLLBACK');
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }

  const { PGlite } = await import('@electric-sql/pglite');
  if (!opts.memory && opts.pgliteDir) {
    mkdirSync(opts.pgliteDir, { recursive: true });
    // PGlite runs inside this process, so a lock file left by a process that was killed
    // (e.g. a dev-server restart) is always stale: remove it so the database can open.
    const pid = join(opts.pgliteDir, 'postmaster.pid');
    if (existsSync(pid)) rmSync(pid);
  }
  const lite = new PGlite(opts.memory ? undefined : opts.pgliteDir);
  await lite.waitReady;
  const wrap = (q: { query: typeof lite.query }): Pick<Db, 'query'> => ({
    async query(sql, params) {
      const r = await q.query(sql, params as unknown[]);
      return { rows: r.rows as never[], affectedRows: r.affectedRows };
    },
  });
  return {
    ...wrap(lite),
    transaction: (fn) => lite.transaction((tx) => fn(wrap(tx as never))),
    close: () => lite.close(),
  };
}

function migrationsDir() {
  // Works both from src/ (tsx/vitest) and dist/ (bundled; migrations copied next to main.js).
  const here = typeof __dirname !== 'undefined' ? __dirname : dirname(fileURLToPath(import.meta.url));
  for (const candidate of [join(here, 'migrations'), join(here, 'db', 'migrations')]) {
    try {
      readdirSync(candidate);
      return candidate;
    } catch {
      /* try next */
    }
  }
  throw new Error('Migrations directory not found');
}

/** Applies pending SQL migrations in filename order, each in its own transaction. */
export async function migrate(db: Db): Promise<string[]> {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const dir = migrationsDir();
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), 'utf8');
    await db.transaction(async (tx) => {
      for (const stmt of splitSql(sql)) await tx.query(stmt);
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
    applied.push(file);
  }
  await lockDownTables(db);
  return applied;
}

/**
 * Turns on row-level security, with no policies, for every table. The server owns the tables, so it is
 * unaffected; but hosted Postgres such as Supabase also exposes tables through a public REST API, and with
 * RLS on and no policies that API can neither read nor write them. Runs on every start, so new tables are covered.
 */
async function lockDownTables(db: Db) {
  await db.query(
    `DO $$ DECLARE t record; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND NOT rowsecurity LOOP EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.tablename); END LOOP; END $$`,
  );
}

function splitSql(sql: string) {
  return sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}
