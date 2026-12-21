import type { Language } from "@prisma/client";
import type { AppEnv } from "@/env";

type Judge0LanguageConfig = Pick<
  AppEnv,
  | "JUDGE0_LANGUAGE_ID_PYTHON"
  | "JUDGE0_LANGUAGE_ID_C"
  | "JUDGE0_LANGUAGE_ID_CPP"
  | "JUDGE0_LANGUAGE_ID_JAVA"
  | "JUDGE0_LANGUAGE_ID_JAVASCRIPT"
>;

const LANGUAGE_ID_ENV_KEYS: Record<Language, keyof Judge0LanguageConfig> = {
  PYTHON: "JUDGE0_LANGUAGE_ID_PYTHON",
  C: "JUDGE0_LANGUAGE_ID_C",
  CPP: "JUDGE0_LANGUAGE_ID_CPP",
  JAVA: "JUDGE0_LANGUAGE_ID_JAVA",
  JAVASCRIPT: "JUDGE0_LANGUAGE_ID_JAVASCRIPT",
};

/**
 * Resolves the server-side Judge0 language ID for an internal language code.
 * IDs come from environment configuration so deployments can pin the exact
 * Judge0 CE image language versions they run.
 */
export function getJudge0LanguageId(
  language: Language,
  env: Judge0LanguageConfig,
): number {
  const value = env[LANGUAGE_ID_ENV_KEYS[language]];
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error(`Missing Judge0 language ID configuration for ${language}.`);
  }
  return value;
}
