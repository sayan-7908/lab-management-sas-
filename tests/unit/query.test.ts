import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseQueryParams, toQueryString } from "@/lib/query";

const schema = z.object({
  q: z.string().trim().max(10).optional(),
  page: z.coerce.number().int().min(1).default(1),
});

describe("toQueryString", () => {
  it("skips empty values and encodes the rest", () => {
    expect(
      toQueryString({
        q: "Aarav Mehta",
        status: "ACTIVE",
        page: 2,
        empty: "",
        nothing: null,
        missing: undefined,
      }),
    ).toBe("?q=Aarav+Mehta&status=ACTIVE&page=2");
  });

  it("returns an empty string when there is nothing to encode", () => {
    expect(toQueryString({ a: "", b: null, c: undefined })).toBe("");
  });

  it("serializes booleans and numbers", () => {
    expect(toQueryString({ page: 3, pageSize: 50 })).toBe("?page=3&pageSize=50");
    expect(toQueryString({ active: true })).toBe("?active=true");
  });
});

describe("parseQueryParams", () => {
  it("parses valid page search params including arrays", () => {
    expect(
      parseQueryParams(schema, {
        q: "  hello ",
        page: "2",
      }),
    ).toEqual({ q: "hello", page: 2 });

    expect(parseQueryParams(schema, { q: ["first", "second"] })).toEqual({
      q: "first",
      page: 1,
    });
  });

  it("falls back to schema defaults for malformed filters", () => {
    expect(parseQueryParams(schema, { page: "not-a-number" })).toEqual({
      page: 1,
    });
    expect(parseQueryParams(schema, { q: "x".repeat(20) })).toEqual({
      page: 1,
    });
    expect(parseQueryParams(schema, undefined)).toEqual({ page: 1 });
  });
});
