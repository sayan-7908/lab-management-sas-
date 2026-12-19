import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import { NotFoundError } from "@/server/api/errors";
import {
  adminServiceContext,
  withAdminMutationParams,
  withAdminReadParams,
} from "@/server/api/admin-route";
import {
  idParamSchema,
  studentUpdateSchema,
} from "@/lib/validations/admin";
import {
  getStudentDetail,
  updateStudent,
} from "@/server/services/admin/people";

export const dynamic = "force-dynamic";

export const GET = withAdminReadParams<{ id: string }>(
  async (_request, _context, params) => {
    const { id } = idParamSchema.parse(params);
    const student = await getStudentDetail(id);
    if (!student) throw new NotFoundError("Student not found.");
    return apiSuccess(student);
  },
);

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(studentUpdateSchema, await readJsonBody(request));
    return apiSuccess(
      await updateStudent(id, input, adminServiceContext(request, context)),
    );
  },
);
