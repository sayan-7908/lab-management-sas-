import { apiSuccess } from "@/server/api/handler";
import { withAdminRead } from "@/server/api/admin-route";
import { getAnnouncementOptions } from "@/server/services/admin/engagement";
import { getLabOptions } from "@/server/services/admin/labs";
import {
  listStudentOptions,
  listTeacherOptions,
} from "@/server/services/admin/people";
import { getReferenceOptions } from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async () => {
  const [reference, teachers, students, labs, announcementTargets] =
    await Promise.all([
      getReferenceOptions(),
      listTeacherOptions(),
      listStudentOptions(),
      getLabOptions(),
      getAnnouncementOptions(),
    ]);
  return apiSuccess({
    ...reference,
    teachers,
    students,
    labs,
    announcementDepartments: announcementTargets.departments,
    announcementLabs: announcementTargets.labs,
  });
});
