import { hash, parseOptions, verify, type Options } from "@node-rs/argon2";

// @node-rs/argon2 exposes `Algorithm` as an ambient const enum, which cannot be
// referenced under `isolatedModules`. Argon2id's numeric value is 2.
const ARGON2ID = 2 as NonNullable<Options["algorithm"]>;

/**
 * OWASP-recommended baseline for Argon2id:
 * 19 MiB memory, 2 iterations, 1 degree of parallelism.
 */
export const ARGON2_OPTIONS: Options = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string,
  password: string,
): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    // Malformed or unsupported hashes must behave like a failed verification.
    return false;
  }
}

/**
 * Returns true when an existing hash was generated with weaker/outdated
 * parameters and should be replaced after a successful login.
 */
export function passwordNeedsRehash(passwordHash: string): boolean {
  try {
    const parsed = parseOptions(passwordHash);
    return (
      parsed.algorithm !== ARGON2ID ||
      parsed.memoryCost < (ARGON2_OPTIONS.memoryCost ?? 0) ||
      parsed.timeCost < (ARGON2_OPTIONS.timeCost ?? 0) ||
      parsed.parallelism !== (ARGON2_OPTIONS.parallelism ?? 1)
    );
  } catch {
    return true;
  }
}
