import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";

/** migrations/ sits at the package root, two levels above src/db and dist/db. */
const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations/", import.meta.url));

type Exec = (sqlText: string) => Promise<unknown>;
type Query = (sqlText: string) => Promise<string[]>;

/**
 * Applies every migrations/*.sql file not yet recorded, in name order, each in
 * its own transaction. `applied` lists names already run; omit it for a fresh
 * database.
 */
export async function runMigrations(exec: Exec, applied: Query = async () => []): Promise<string[]> {
  await exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const done = new Set(await applied("SELECT name FROM schema_migrations"));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  const ran: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const body = await readFile(MIGRATIONS_DIR + file, "utf8");
    const name = file.replaceAll("'", "''");
    await exec(`BEGIN;\n${body}\nINSERT INTO schema_migrations (name) VALUES ('${name}');\nCOMMIT;`);
    ran.push(file);
  }
  return ran;
}

/** CLI: `node dist/db/migrate.js` with DATABASE_ADMIN_URL set to the owner role. */
async function main() {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error("DATABASE_ADMIN_URL is required to run migrations");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const ran = await runMigrations(
      (text) => client.query(text),
      async (text) => (await client.query<{ name: string }>(text)).rows.map((r) => r.name),
    );
    console.log(ran.length ? `Applied: ${ran.join(", ")}` : "Database is up to date");
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
