import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import { NotFoundError } from "@/server/api/errors";
import {
  adminServiceContext,
  withAdminMutationParams,
  withAdminReadParams,
} from "@/server/api/admin-route";
import {
  idParamSchema,
  teacherUpdateSchema,
} from "@/lib/validations/admin";
import {
  getTeacherDetail,
  updateTeacher,
} from "@/server/services/admin/people";

export const dynamic = "force-dynamic";

export const GET = withAdminReadParams<{ id: string }>(
  async (_request, _context, params) => {
    const { id } = idParamSchema.parse(params);
    const teacher = await getTeacherDetail(id);
    if (!teacher) throw new NotFoundError("Teacher not found.");
    return apiSuccess(teacher);
  },
);

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(teacherUpdateSchema, await readJsonBody(request));
    return apiSuccess(
      await updateTeacher(id, input, adminServiceContext(request, context)),
    );
  },
);
