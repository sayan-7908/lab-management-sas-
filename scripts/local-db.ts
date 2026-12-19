/**
 * Optional local PostgreSQL fallback for machines without Docker.
 *
 * Usage:
 *   npm run db:local:start   # starts PostgreSQL on LOCAL_DB_PORT (default 5433)
 *   npm run db:local:stop    # stops the local cluster
 *
 * The primary development workflow remains Docker Compose (`docker-compose.dev.yml`).
 */
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const projectRoot = process.cwd();
const dataDir = path.resolve(projectRoot, ".local", "postgres");
const port = Number(process.env.LOCAL_DB_PORT ?? 5433);
const user = "postgres";
const password = "postgres";
const databases = ["college_code_hub", "college_code_hub_test"];

async function platformBinaries(): Promise<{ pg_ctl: string }> {
  const platform = process.platform === "win32" ? "windows" : process.platform;
  const packageName = `@embedded-postgres/${platform}-${process.arch}`;
  const binaries = (await import(packageName)) as { pg_ctl: string };
  return binaries;
}

async function stopServer(): Promise<void> {
  if (!existsSync(dataDir)) {
    console.log("No local PostgreSQL cluster found at .local/postgres.");
    return;
  }

  try {
    const { pg_ctl } = await platformBinaries();
    execFileSync(pg_ctl, ["-D", dataDir, "-m", "fast", "stop"], {
      stdio: "inherit",
    });
    console.log("Local PostgreSQL stopped.");
  } catch (error) {
    console.error("Could not stop local PostgreSQL. It may already be stopped.");
    console.error(error instanceof Error ? error.message : error);
  }
}

async function ensureDatabases(pg: EmbeddedPostgres): Promise<void> {
  const client = pg.getPgClient("postgres", "127.0.0.1");
  await client.connect();
  try {
    for (const database of databases) {
      const existing = await client.query(
        "SELECT 1 FROM pg_database WHERE datname = $1",
        [database],
      );
      if (existing.rowCount === 0) {
        // Database names come from a fixed local allow-list, never user input.
        await client.query(`CREATE DATABASE "${database}"`);
        console.log(`Created database ${database}.`);
      }
    }
  } finally {
    await client.end();
  }
}

async function startServer(): Promise<void> {
  const needsInit = !existsSync(path.join(dataDir, "PG_VERSION"));
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    port,
    user,
    password,
    persistent: true,
    autoRehydrateSymlinks: true,
    onLog: (message) => {
      if (process.env.LOG_LEVEL === "debug") console.log(`[postgres] ${message}`);
    },
    onError: (message) => {
      console.error(`[postgres] ${message instanceof Error ? message.message : message}`);
    },
  });

  try {
    if (needsInit) {
      console.log(`Initialising local PostgreSQL cluster at ${dataDir}...`);
      await pg.initialise();
    }
    await pg.start();
    await ensureDatabases(pg);
    console.log(`Local PostgreSQL is ready on 127.0.0.1:${port}.`);
    console.log(
      `DATABASE_URL="postgresql://${user}:${password}@127.0.0.1:${port}/college_code_hub?schema=public"`,
    );
    console.log("Press Ctrl+C to stop.");

    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      await pg.stop().catch(() => undefined);
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    // Keep the foreground process alive while PostgreSQL runs.
    setInterval(() => undefined, 60_000);
  } catch (error) {
    console.error("Failed to start local PostgreSQL.");
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

async function main(): Promise<void> {
  if (process.argv.includes("--stop")) {
    await stopServer();
  } else {
    await startServer();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
