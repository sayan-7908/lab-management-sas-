import type { z } from "zod";

export type QueryValue = string | number | boolean | null | undefined;

type SearchParamsRecord = Record<string, string | string[] | undefined>;

/**
 * Parses Next.js page searchParams with a Zod schema and falls back to the
 * schema defaults when a user supplies malformed filter values. This keeps
 * tampered query strings from crashing admin list pages.
 */
export function parseQueryParams<T>(
  schema: z.ZodType<T>,
  record: SearchParamsRecord | undefined,
): T {
  const params = toSearchParams(record);
  const raw: Record<string, string> = {};
  params.forEach((value, key) => {
    if (value.length > 0) raw[key] = value;
  });
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return schema.parse({});
}

/** Builds a URLSearchParams from Next.js page searchParams. */
export function toSearchParams(
  record: Record<string, string | string[] | undefined> | undefined,
): URLSearchParams {
  const params = new URLSearchParams();
  if (!record) return params;
  for (const [key, value] of Object.entries(record)) {
    if (Array.isArray(value)) {
      const first = value[0];
      if (first) params.set(key, first);
    } else if (value !== undefined && value.length > 0) {
      params.set(key, value);
    }
  }
  return params;
}

/**
 * Serializes query parameters into a URL query string, omitting empty values.
 * Always returns a string beginning with "?" or an empty string.
 */
export function toQueryString(record: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}
