import {
  AdminApiError,
  adminApiRequest,
  errorDetails,
  errorMessage,
  type ApiEnvelope,
  type ApiRequestOptions,
} from "@/lib/admin-client";

/**
 * Calls a same-origin student API endpoint using the JSON/CSRF conventions
 * enforced by the student route wrappers.
 */
export function studentApiRequest<T>(
  url: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  return adminApiRequest<T>(url, options);
}

export { errorDetails, errorMessage };
export type { ApiEnvelope, ApiRequestOptions };
export { AdminApiError as StudentApiError };
