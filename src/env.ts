import { z } from "zod";

const positiveInt = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const booleanFlag = (fallback: boolean) =>
  z.preprocess((value) => {
    if (typeof value === "boolean") return value;
    if (typeof value !== "string") return undefined;
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "1") return true;
    if (normalized === "false" || normalized === "0" || normalized === "") {
      return false;
    }
    return value;
  }, z.boolean().default(fallback));

const optionalSecret = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().min(1).optional(),
);

/** Values that must never be accepted as production secrets. */
const PLACEHOLDER_SECRET_PATTERN =
  /(replace[-_ ]?with|change[-_ ]?me|changeme|your[-_ ]?secret|placeholder|example[-_ ]?secret|development[-_ ]?secret|^secret$|^password$|^postgres$)/i;

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

function isWeakProductionSecret(value: string): boolean {
  if (PLACEHOLDER_SECRET_PATTERN.test(value)) return true;
  // Reject trivial repetition (e.g. "aaaaaaaa...") and low-entropy strings.
  const uniqueChars = new Set(value).size;
  return uniqueChars < 8;
}

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    REDIS_URL: z.string().min(1, "REDIS_URL is required"),
    NEXTAUTH_URL: z.string().url("NEXTAUTH_URL must be a valid URL"),
    NEXTAUTH_SECRET: z
      .string()
      .min(32, "NEXTAUTH_SECRET must be at least 32 characters"),
    SESSION_MAX_AGE_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(604_800)
      .default(28_800),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    /**
     * Local-only escape hatch for production-build verification over
     * loopback HTTP (CI smoke/E2E). Never enable on a public deployment; it is
     * ignored unless the URL host is localhost/127.0.0.1/::1.
     */
    ALLOW_INSECURE_LOCAL_HTTP: booleanFlag(false),

    // Judge0 CE (server/worker only; never exposed to the browser).
    JUDGE0_URL: z
      .string()
      .url("JUDGE0_URL must be a valid URL")
      .default("http://localhost:2358"),
    JUDGE0_AUTH_TOKEN: optionalSecret,
    JUDGE0_REQUEST_TIMEOUT_MS: positiveInt(1_000, 60_000, 15_000),
    JUDGE0_POLL_INTERVAL_MS: positiveInt(100, 5_000, 500),
    JUDGE0_POLL_MAX_ATTEMPTS: positiveInt(1, 600, 120),
    JUDGE0_MAX_OUTPUT_CHARS: positiveInt(1_000, 100_000, 10_000),
    JUDGE0_LANGUAGE_ID_PYTHON: positiveInt(1, 10_000, 71),
    JUDGE0_LANGUAGE_ID_C: positiveInt(1, 10_000, 50),
    JUDGE0_LANGUAGE_ID_CPP: positiveInt(1, 10_000, 54),
    JUDGE0_LANGUAGE_ID_JAVA: positiveInt(1, 10_000, 62),
    JUDGE0_LANGUAGE_ID_JAVASCRIPT: positiveInt(1, 10_000, 63),

    // Submission queue and limits.
    SUBMISSION_QUEUE_NAME: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[A-Za-z0-9_-]+$/, "SUBMISSION_QUEUE_NAME contains invalid characters")
      .default("code-submissions"),
    SUBMISSION_QUEUE_PREFIX: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9_-]+$/, "SUBMISSION_QUEUE_PREFIX contains invalid characters")
      .default("college-code-hub"),
    SUBMISSION_MAX_SOURCE_CHARS: positiveInt(1_000, 200_000, 65_536),
    SUBMISSION_MAX_CUSTOM_INPUT_CHARS: positiveInt(100, 100_000, 10_000),
    SUBMISSION_RUN_RATE_LIMIT: positiveInt(1, 1_000, 10),
    SUBMISSION_RUN_RATE_WINDOW_SECONDS: positiveInt(1, 3_600, 60),
    SUBMISSION_SUBMIT_RATE_LIMIT: positiveInt(1, 1_000, 5),
    SUBMISSION_SUBMIT_RATE_WINDOW_SECONDS: positiveInt(1, 3_600, 60),
    SUBMISSION_JOB_ATTEMPTS: positiveInt(1, 10, 3),
    SUBMISSION_JOB_BACKOFF_MS: positiveInt(100, 60_000, 2_000),
    SUBMISSION_ENQUEUE_TIMEOUT_MS: positiveInt(500, 60_000, 5_000),
    SUBMISSION_STUCK_TIMEOUT_MS: positiveInt(30_000, 3_600_000, 600_000),
    SUBMISSION_WORKER_CONCURRENCY: positiveInt(1, 50, 4),
    SUBMISSION_SWEEP_INTERVAL_MS: positiveInt(5_000, 3_600_000, 60_000),

    // Phase 6 scheduled maintenance jobs.
    LEADERBOARD_REBUILD_INTERVAL_MS: positiveInt(5_000, 3_600_000, 300_000),
    NOTIFICATION_JOB_INTERVAL_MS: positiveInt(5_000, 3_600_000, 60_000),

    // Worker liveness endpoint (bound to loopback inside the container).
    WORKER_HEALTH_PORT: positiveInt(1024, 65_535, 3001),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return;

    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(env.NEXTAUTH_URL);
    } catch {
      parsedUrl = null;
    }

    if (parsedUrl) {
      const loopback = isLoopbackHostname(parsedUrl.hostname);
      if (parsedUrl.protocol !== "https:") {
        if (!(env.ALLOW_INSECURE_LOCAL_HTTP && loopback)) {
          ctx.addIssue({
            code: "custom",
            path: ["NEXTAUTH_URL"],
            message:
              "NEXTAUTH_URL must use https in production (TLS termination at the reverse proxy).",
          });
        }
      }
    }

    if (isWeakProductionSecret(env.NEXTAUTH_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["NEXTAUTH_SECRET"],
        message:
          "NEXTAUTH_SECRET must be a strong randomly generated value in production.",
      });
    }

    if (!env.JUDGE0_AUTH_TOKEN) {
      ctx.addIssue({
        code: "custom",
        path: ["JUDGE0_AUTH_TOKEN"],
        message: "JUDGE0_AUTH_TOKEN is required in production.",
      });
    } else if (isWeakProductionSecret(env.JUDGE0_AUTH_TOKEN)) {
      ctx.addIssue({
        code: "custom",
        path: ["JUDGE0_AUTH_TOKEN"],
        message:
          "JUDGE0_AUTH_TOKEN must be a strong randomly generated value in production.",
      });
    }

    // Local production-build checks run against the local embedded database,
    // whose password is intentionally the local default. Everywhere else a
    // default/placeholder database password is rejected.
    const allowLocalDefaults =
      env.ALLOW_INSECURE_LOCAL_HTTP &&
      parsedUrl !== null &&
      isLoopbackHostname(parsedUrl.hostname);
    if (!allowLocalDefaults) {
      let dbPassword: string | null = null;
      try {
        const dbUrl = new URL(env.DATABASE_URL);
        dbPassword = decodeURIComponent(dbUrl.password);
      } catch {
        dbPassword = null;
      }
      if (
        dbPassword === null ||
        dbPassword.length === 0 ||
        PLACEHOLDER_SECRET_PATTERN.test(dbPassword) ||
        dbPassword.length < 12
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["DATABASE_URL"],
          message:
            "DATABASE_URL must contain a strong non-placeholder database password in production.",
        });
      }
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

/** Test helper: validates arbitrary env input without touching the cache. */
export function validateEnv(input: Record<string, unknown>) {
  return envSchema.safeParse(input);
}

let cachedEnv: AppEnv | null = null;

/**
 * Validates and returns server environment configuration.
 * The value is cached after the first successful parse.
 */
export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

/** Test helper; production code should never call this. */
export function resetEnvCacheForTests(): void {
  cachedEnv = null;
}
