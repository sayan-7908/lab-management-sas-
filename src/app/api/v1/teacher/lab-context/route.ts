import { getEnv } from "@/env";
import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  withTeacherAction,
  withTeacherMutation,
  withTeacherRead,
} from "@/server/api/teacher-route";
import { teacherLabSelectionSchema } from "@/lib/validations/teaching";
import {
  getTeacherLabContext,
  requireTeacherLabAssignment,
  TEACHER_LAB_COOKIE,
  teacherLabCookieClearOptions,
  teacherLabCookieOptions,
} from "@/server/services/teaching/shared";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (_request, context) =>
  apiSuccess(await getTeacherLabContext(context.user.id)),
);

export const POST = withTeacherMutation(async (request, context) => {
  const input = parseJsonBody(
    teacherLabSelectionSchema,
    await readJsonBody(request),
  );
  await requireTeacherLabAssignment(context.user.id, input.labId);
  const labContext = await getTeacherLabContext(context.user.id, undefined, {
    selectedLabId: input.labId,
  });
  const response = apiSuccess(labContext);
  response.cookies.set(
    TEACHER_LAB_COOKIE,
    input.labId,
    teacherLabCookieOptions(getEnv().NEXTAUTH_URL),
  );
  return response;
});

export const DELETE = withTeacherAction(async (_request, context) => {
  const labContext = await getTeacherLabContext(context.user.id, undefined, {
    selectedLabId: null,
  });
  const response = apiSuccess(labContext);
  response.cookies.set(
    TEACHER_LAB_COOKIE,
    "",
    teacherLabCookieClearOptions(getEnv().NEXTAUTH_URL),
  );
  return response;
});
