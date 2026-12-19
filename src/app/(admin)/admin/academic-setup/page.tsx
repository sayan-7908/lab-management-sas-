import type { Metadata } from "next";
import Link from "next/link";
import {
  AcademicSessionManager,
  BatchManager,
  CourseManager,
  SemesterManager,
} from "@/components/admin/academic-setup-managers";
import { PageHeader } from "@/components/shared/page-header";
import { requireRole } from "@/server/auth/session";
import {
  listAcademicSessions,
  listBatches,
  listCourses,
  listDepartments,
  listSemesters,
} from "@/server/services/admin/reference-data";

export const metadata: Metadata = {
  title: "Academic setup",
};

const SECTIONS = [
  { id: "sessions", label: "Academic sessions" },
  { id: "semesters", label: "Semesters" },
  { id: "batches", label: "Batches" },
  { id: "courses", label: "Courses" },
];

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export default async function AcademicSetupPage() {
  await requireRole("SUPER_ADMIN");
  const [sessions, semesters, batches, courses, departments] = await Promise.all([
    listAcademicSessions(),
    listSemesters(),
    listBatches(),
    listCourses(),
    listDepartments(),
  ]);

  const departmentOptions = departments.map((department) => ({
    id: department.id,
    label: `${department.code} — ${department.name}${department.isActive ? "" : " (inactive)"}`,
  }));
  return (
    <>
      <PageHeader
        title="Academic setup"
        description="Maintain academic sessions, semesters, batches, and courses. These records drive students, lab assignments, and schedules."
        actions={
          <div className="flex flex-wrap gap-1.5">
            {SECTIONS.map((section) => (
              <Link
                key={section.id}
                href={`#${section.id}`}
                className="rounded-full border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                {section.label}
              </Link>
            ))}
          </div>
        }
      />

      <div className="space-y-12">
        <section id="sessions" className="scroll-mt-24">
          <div className="mb-4">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              Academic sessions
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Sessions group lab batches, enrollments, and schedules by academic year.
            </p>
          </div>
          <AcademicSessionManager
            sessions={sessions.map((session) => ({
              id: session.id,
              name: session.name,
              startDate: isoDate(session.startDate),
              endDate: isoDate(session.endDate),
              isActive: session.isActive,
              counts: {
                batches: session._count.batches,
                labBatches: session._count.labBatches,
                labEnrollments: session._count.labEnrollments,
                labSchedules: session._count.labSchedules,
              },
            }))}
          />
        </section>

        <section id="semesters" className="scroll-mt-24">
          <div className="mb-4">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              Semesters
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Semesters are shared across departments and assigned to students and courses.
            </p>
          </div>
          <SemesterManager
            semesters={semesters.map((semester) => ({
              id: semester.id,
              number: semester.number,
              label: semester.label,
              counts: {
                students: semester._count.students,
                courses: semester._count.courses,
              },
            }))}
          />
        </section>

        <section id="batches" className="scroll-mt-24">
          <div className="mb-4">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              Batches
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Batches group students admitted to a department in a given year.
            </p>
          </div>
          <BatchManager
            batches={batches.map((batch) => ({
              id: batch.id,
              code: batch.code,
              name: batch.name,
              departmentId: batch.departmentId,
              departmentLabel: `${batch.department.code} — ${batch.department.name}`,
              admissionYear: batch.admissionYear,
              entrySessionId: batch.entrySessionId,
              entrySessionName: batch.entrySession?.name ?? null,
              counts: {
                students: batch._count.students,
                labBatches: batch._count.labBatches,
                labEnrollments: batch._count.labEnrollments,
                labSchedules: batch._count.labSchedules,
              },
            }))}
            departments={departmentOptions}
            sessions={sessions.map((session) => ({
              id: session.id,
              label: session.name,
            }))}
          />
        </section>

        <section id="courses" className="scroll-mt-24">
          <div className="mb-4">
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              Courses
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Courses can be attached to lab schedule slots.
            </p>
          </div>
          <CourseManager
            courses={courses.map((course) => ({
              id: course.id,
              code: course.code,
              name: course.name,
              departmentId: course.departmentId,
              departmentLabel: `${course.department.code} — ${course.department.name}`,
              semesterId: course.semesterId,
              semesterLabel: course.semester
                ? `Semester ${course.semester.number} — ${course.semester.label}`
                : null,
              credits: course.credits,
              isActive: course.isActive,
              scheduleCount: course._count.labSchedules,
            }))}
            departments={departmentOptions}
            semesters={semesters.map((semester) => ({
              id: semester.id,
              label: `Semester ${semester.number} — ${semester.label}`,
            }))}
          />
        </section>
      </div>
    </>
  );
}
