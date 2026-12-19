import { hash } from "@node-rs/argon2";
import { describe, expect, it } from "vitest";
import {
  ARGON2_OPTIONS,
  hashPassword,
  passwordNeedsRehash,
  verifyPassword,
} from "@/server/auth/password";

describe("Argon2id password helpers", () => {
  it("hashes with the OWASP baseline parameters", async () => {
    const passwordHash = await hashPassword("Strong#Password123");

    expect(passwordHash.startsWith("$argon2id$")).toBe(true);
    expect(passwordHash).toContain("m=19456,t=2,p=1");
    expect(passwordNeedsRehash(passwordHash)).toBe(false);
    expect(ARGON2_OPTIONS.memoryCost).toBe(19_456);
  });

  it("produces salted hashes and verifies only the correct password", async () => {
    const first = await hashPassword("Strong#Password123");
    const second = await hashPassword("Strong#Password123");

    expect(first).not.toBe(second);
    await expect(verifyPassword(first, "Strong#Password123")).resolves.toBe(true);
    await expect(verifyPassword(first, "Strong#Password124")).resolves.toBe(false);
  });

  it("treats malformed hashes as failed verification", async () => {
    await expect(verifyPassword("not-a-real-hash", "Strong#Password123")).resolves.toBe(
      false,
    );
    await expect(verifyPassword("", "Strong#Password123")).resolves.toBe(false);
  });

  it("flags weaker or malformed hashes for rehash", async () => {
    const weakerHash = await hash("Strong#Password123", {
      memoryCost: 4_096,
      timeCost: 1,
      parallelism: 1,
    });

    expect(passwordNeedsRehash(weakerHash)).toBe(true);
    expect(passwordNeedsRehash("garbage")).toBe(true);
  });
});
