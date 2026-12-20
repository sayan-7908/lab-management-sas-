import { parseJsonBody, readOptionalJsonBody } from "@/server/api/handler";
import {
  assignmentActionSchema,
  type AssignmentActionInput,
} from "@/lib/validations/teaching";

/**
 * Reads an optional JSON action body for super-admin override routes.
 * Missing bodies are treated as an empty object; when supplied, the body must
 * satisfy the shared override schema and be valid JSON.
 */
export async function readOptionalAssignmentAction(
  request: Request,
): Promise<AssignmentActionInput> {
  const body = await readOptionalJsonBody(request);
  if (body === undefined) return {};
  return parseJsonBody(assignmentActionSchema, body);
}
