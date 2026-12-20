import {
  adminApiRequest,
  errorDetails,
  errorMessage,
  type ApiEnvelope,
  type ApiRequestOptions,
  AdminApiError,
} from "@/lib/admin-client";

export type { ApiEnvelope, ApiRequestOptions };
export { AdminApiError, errorDetails, errorMessage };

/** Calls a same-origin teacher API endpoint using the shared JSON/CSRF conventions. */
export const teacherApiRequest = adminApiRequest;
