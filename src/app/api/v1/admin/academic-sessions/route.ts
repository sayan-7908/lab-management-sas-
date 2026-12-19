import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import { academicSessionCreateSchema } from "@/lib/validations/admin";
import {
  createAcademicSession,
  listAcademicSessions,
} from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async () =>
  apiSuccess(await listAcademicSessions()),
);

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(
    academicSessionCreateSchema,
    await readJsonBody(request),
  );
  return apiSuccess(
    await createAcademicSession(
      input,
      adminServiceContext(request, context),
    ),
    { status: 201 },
  );
});
