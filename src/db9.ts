import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

export type Db9Options = {
  dbId: string;
  cwd?: string;
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function getDb9DbId(): string {
  return requireEnv("DB9_DB_ID");
}

function defaultDb9Env(): NodeJS.ProcessEnv {
  // Do NOT log DB9_API_KEY.
  // We pass through environment so db9 can read DB9_API_KEY or ~/.db9/credentials.
  return { ...process.env };
}

async function runDb9(args: string[], cwd?: string): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync("db9", args, {
      cwd,
      env: defaultDb9Env(),
      maxBuffer: 10 * 1024 * 1024
    });

    // db9 may print progress to stderr; include it only if stdout is empty.
    const out = String(stdout ?? "").trim();
    const err = String(stderr ?? "").trim();
    return out.length ? out : err;
  } catch (e: any) {
    const msg = [
      e?.message ? String(e.message) : "db9 failed",
      e?.stdout ? String(e.stdout).trim() : "",
      e?.stderr ? String(e.stderr).trim() : ""
    ]
      .filter(Boolean)
      .join("\n");
    throw new Error(msg);
  }
}

export async function sqlQuery(sql: string, opts: Db9Options): Promise<string> {
  return runDb9(["db", "sql", opts.dbId, "-q", sql], opts.cwd);
}

export async function sqlFile(filePath: string, opts: Db9Options): Promise<string> {
  const resolved = path.resolve(filePath);
  return runDb9(["db", "sql", opts.dbId, "-f", resolved], opts.cwd);
}

export async function withTransaction<T>(
  fn: (q: (sql: string) => Promise<string>) => Promise<T>,
  opts: Db9Options
): Promise<T> {
  await sqlQuery("BEGIN;", opts);
  try {
    const result = await fn((sql) => sqlQuery(sql, opts));
    await sqlQuery("COMMIT;", opts);
    return result;
  } catch (err) {
    try {
      await sqlQuery("ROLLBACK;", opts);
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}
