export interface ApiEnvelope<T> {
  data: T;
  meta?: Record<string, unknown>;
}

interface ApiErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: Array<{ path?: string; message?: string }> | unknown;
  };
  requestId?: string;
}

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Array<{ path?: string; message?: string }>;

  constructor(
    message: string,
    options: {
      status: number;
      code?: string;
      details?: Array<{ path?: string; message?: string }>;
    },
  ) {
    super(message);
    this.name = "AdminApiError";
    this.status = options.status;
    this.code = options.code ?? "REQUEST_FAILED";
    this.details = options.details ?? [];
  }
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
}

/**
 * Calls a same-origin admin API endpoint using the JSON/CSRF conventions
 * enforced by the route wrappers. Throws AdminApiError with the server's
 * human-readable message so forms can display it directly.
 */
export async function adminApiRequest<T>(
  url: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      credentials: "same-origin",
    });
  } catch {
    throw new AdminApiError(
      "A network error interrupted the request. Please try again.",
      { status: 0, code: "NETWORK_ERROR" },
    );
  }

  let payload: (ApiEnvelope<T> & ApiErrorEnvelope) | null = null;
  try {
    payload = (await response.json()) as ApiEnvelope<T> & ApiErrorEnvelope;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const details = Array.isArray(payload?.error?.details)
      ? (payload.error.details as Array<{ path?: string; message?: string }>)
      : [];
    const fallback =
      response.status === 401
        ? "Your session has expired. Sign in again to continue."
        : "The request could not be completed. Please try again.";
    throw new AdminApiError(payload?.error?.message ?? fallback, {
      status: response.status,
      code: payload?.error?.code,
      details,
    });
  }

  if (payload === null || !("data" in payload)) {
    return undefined as T;
  }
  return payload.data;
}

export function errorMessage(error: unknown): string {
  if (error instanceof AdminApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

export function errorDetails(
  error: unknown,
): Array<{ path?: string; message?: string }> {
  if (error instanceof AdminApiError) return error.details;
  return [];
}
