import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CalendarClock,
  ClipboardList,
  GraduationCap,
  SquareTerminal,
} from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { idParamSchema } from "@/lib/validations/admin";
import { NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { isNoActiveLabError } from "@/server/services/teaching/shared";
import { getTeacherLabStudentDetail } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "Student detail",
};

export default async function TeacherStudentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireRole("TEACHER");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();

  let data: Awaited<ReturnType<typeof getTeacherLabStudentDetail>> | null = null;
  try {
    data = await getTeacherLabStudentDetail(user.id, parsed.data.id);
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <BackLink href="/teacher/students" label="Back to students" />
          <PageHeader title="Student detail" description="Student enrolled in your selected lab." />
          <NoActiveLabNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  if (!data) notFound();

  const { student, enrollments, targetedAssignments } = data;

  return (
    <>
      <BackLink href="/teacher/students" label="Back to students" />
      <PageHeader
        title={student.user.name}
        description={`Read-only student record scoped to your selected lab (${student.studentId}).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {student.studentId}
            </Badge>
            <StatusBadge status={student.user.status} />
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="size-4 text-primary" />
                Student profile
              </CardTitle>
              <CardDescription>
                Academic placement and account metadata visible to teachers.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Full name", value: student.user.name },
                  { label: "Email", value: student.user.email },
                  {
                    label: "Department",
                    value: `${student.department.code} — ${student.department.name}`,
                  },
                  {
                    label: "Current semester",
                    value: student.currentSemester.label,
                  },
                  {
                    label: "Batch",
                    value: student.batch
                      ? `${student.batch.code} — ${student.batch.name}`
                      : "Not assigned",
                  },
                  {
                    label: "Roll number",
                    value: student.rollNumber || "Not provided",
                  },
                  {
                    label: "Admission year",
                    value: String(student.admissionYear),
                  },
                ]}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ClipboardList className="size-4 text-primary" />
                Targeted published assignments
              </CardTitle>
              <CardDescription>
                Published assignments in your selected lab that target this student&apos;s
                batches or the whole lab.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {targetedAssignments.length === 0 ? (
                <EmptyState
                  icon={ClipboardList}
                  title="No published assignments target this student"
                  description="Publish an assignment for the student's batch or the whole lab to make it available."
                  className="py-6"
                />
              ) : (
                <div className="divide-y rounded-lg border">
                  {targetedAssignments.map((assignment) => (
                    <div key={assignment.id} className="p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={`/teacher/assignments/${assignment.id}`}
                            className="text-sm font-medium text-foreground hover:underline"
                          >
                            {assignment.title}
                          </Link>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {assignment.questionCount} question
                            {assignment.questionCount === 1 ? "" : "s"} ·{" "}
                            {assignment.totalPoints} pts · due{" "}
                            {formatDateTime(assignment.dueAt)}
                          </p>
                        </div>
                        <Badge variant={assignment.eligibleNow ? "success" : "muted"}>
                          {assignment.eligibleNow
                            ? "Eligible via active enrollment"
                            : "No active enrollment in targeted batches"}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {assignment.targetedWholeLab
                          ? "Targets the whole lab"
                          : "Targets selected batches"}{" "}
                        · Starts {formatDateTime(assignment.startAt)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="size-4 text-primary" />
                Lab enrollments
              </CardTitle>
              <CardDescription>
                Enrollment history in this lab only.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="divide-y rounded-lg border">
                {enrollments.map((enrollment) => (
                  <div key={enrollment.id} className="space-y-1.5 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs text-foreground">
                        {enrollment.batch.code}
                      </span>
                      <StatusBadge status={enrollment.status} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {enrollment.academicSession.name}
                      {enrollment.academicSession.isActive ? " (active)" : ""}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Enrolled {formatDateTime(enrollment.enrolledAt)}
                      {enrollment.droppedAt
                        ? ` · Closed ${formatDateTime(enrollment.droppedAt)}`
                        : ""}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarClock className="size-4 text-primary" />
                Submission history
              </CardTitle>
              <CardDescription>
                Submission and grading data is not available yet.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Alert variant="info">
                <SquareTerminal />
                <AlertDescription>
                  Student submissions, attempts, and grades will appear here once
                  the submission review and gradebook workflows are implemented.
                  No placeholder scores are shown.
                </AlertDescription>
              </Alert>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
