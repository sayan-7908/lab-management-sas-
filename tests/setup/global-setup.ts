import { execFileSync } from "node:child_process";
import path from "node:path";
import { config as loadDotenv } from "dotenv";

const DEFAULT_TEST_DATABASE_URL =
  "postgresql://postgres:postgres@localhost:5432/college_code_hub_test?schema=public";

function assertSafeTestDatabase(urlString: string): void {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }

  if (!url.protocol.startsWith("postgres")) {
    throw new Error("TEST_DATABASE_URL must use the postgres protocol.");
  }

  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!/test/i.test(databaseName)) {
    throw new Error(
      `Refusing to run integration tests against database "${databaseName}": ` +
        "the test database name must contain \"test\".",
    );
  }
}

export default function setup(): void {
  loadDotenv({ quiet: true });

  const testDatabaseUrl =
    process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
  assertSafeTestDatabase(testDatabaseUrl);

  const prismaCli = path.resolve(
    process.cwd(),
    "node_modules",
    "prisma",
    "build",
    "index.js",
  );

  try {
    execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: testDatabaseUrl,
      },
      stdio: "pipe",
    });
  } catch (error) {
    const failure = error as {
      stdout?: Buffer | string;
      stderr?: Buffer | string;
      message?: string;
    };
    const output = `${String(failure.stdout ?? "")}\n${String(failure.stderr ?? "")}`.trim();
    throw new Error(
      `Failed to apply migrations to the test database.\n${output || failure.message || ""}`,
    );
  }
}
