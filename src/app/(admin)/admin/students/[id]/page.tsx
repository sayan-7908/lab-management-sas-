import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BookOpen,
  CalendarClock,
  GraduationCap,
  KeyRound,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import {
  PersonStatusForm,
  StudentEditForm,
} from "@/components/admin/people-forms";
import { ResetPasswordButton } from "@/components/admin/reset-password-button";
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
import { formatDateOnly, formatDateTime } from "@/lib/format";
import { idParamSchema } from "@/lib/validations/admin";
import { requireRole } from "@/server/auth/session";
import { getStudentDetail } from "@/server/services/admin/people";
import { getReferenceOptions, listDepartments } from "@/server/services/admin/reference-data";

export const metadata: Metadata = {
  title: "Student profile",
};

export default async function AdminStudentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole("SUPER_ADMIN");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();
  const [student, options, departments] = await Promise.all([
    getStudentDetail(parsed.data.id),
    getReferenceOptions(),
    listDepartments(),
  ]);
  if (!student) notFound();

  const departmentOptions = departments.map((department) => ({
    id: department.id,
    code: department.code,
    name: department.name,
    isActive: department.isActive,
  }));

  return (
    <>
      <BackLink href="/admin/students" label="Back to students" />
      <PageHeader
        title={student.user.name}
        description={`Student record and account controls for ${student.studentId}.`}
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
                Profile overview
              </CardTitle>
              <CardDescription>
                Academic placement and account metadata.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Full name", value: student.user.name },
                  { label: "Email", value: student.user.email },
                  { label: "Phone", value: student.user.phone || "Not provided" },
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
                  { label: "Roll number", value: student.rollNumber || "Not provided" },
                  { label: "Admission year", value: String(student.admissionYear) },
                  {
                    label: "Last sign-in",
                    value: formatDateTime(student.user.lastLoginAt),
                  },
                  {
                    label: "Account created",
                    value: formatDateTime(student.user.createdAt),
                  },
                ]}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserRound className="size-4 text-primary" />
                Edit student profile
              </CardTitle>
              <CardDescription>
                Update contact details and academic placement. Status changes are
                handled separately in the account status card.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <StudentEditForm
                student={{
                  id: student.id,
                  name: student.user.name,
                  email: student.user.email,
                  phone: student.user.phone,
                  studentId: student.studentId,
                  departmentId: student.departmentId,
                  currentSemesterId: student.currentSemesterId,
                  batchId: student.batchId,
                  rollNumber: student.rollNumber,
                  admissionYear: student.admissionYear,
                }}
                departments={departmentOptions}
                semesters={options.semesters}
                batches={options.batches}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="size-4 text-primary" />
                Lab enrollments
              </CardTitle>
              <CardDescription>
                All lab enrollments across academic sessions.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {student.enrollments.length === 0 ? (
                <EmptyState
                  icon={BookOpen}
                  title="No lab enrollments yet"
                  description="Enroll this student from a lab's detail page, or assign their batch to a lab."
                />
              ) : (
                <div className="divide-y rounded-lg border">
                  {student.enrollments.map((enrollment) => (
                    <div
                      key={enrollment.id}
                      className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/admin/labs/${enrollment.lab.id}`}
                          className="text-sm font-medium text-foreground hover:underline"
                        >
                          {enrollment.lab.name}
                        </Link>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          <span className="font-mono">{enrollment.lab.code}</span> ·{" "}
                          {enrollment.academicSession.name} ·{" "}
                          {enrollment.batch.code}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Enrolled {formatDateOnly(enrollment.enrolledAt)}
                          {enrollment.droppedAt
                            ? ` · Closed ${formatDateOnly(enrollment.droppedAt)}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={enrollment.source} />
                        <StatusBadge status={enrollment.status} />
                      </div>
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
                <ShieldCheck className="size-4 text-primary" />
                Account status
              </CardTitle>
              <CardDescription>
                Suspending or deactivating an account immediately signs out all
                sessions.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PersonStatusForm
                kind="students"
                profileId={student.id}
                name={student.user.name}
                currentStatus={student.user.status}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="size-4 text-primary" />
                Password reset
              </CardTitle>
              <CardDescription>
                Issue a temporary password that must be changed at next sign-in.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {student.user.mustChangePassword && (
                <Alert variant="warning">
                  <AlertDescription>
                    This account is awaiting a forced password change.
                  </AlertDescription>
                </Alert>
              )}
              <ResetPasswordButton
                userId={student.userId}
                name={student.user.name}
                email={student.user.email}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarClock className="size-4 text-primary" />
                Coding performance
              </CardTitle>
              <CardDescription>
                Submission-derived progress will appear here in a later phase.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <EmptyState
                icon={CalendarClock}
                title="Not available yet"
                description="Coding performance analytics will appear with the analytics phase. No synthetic submission data is shown."
                className="py-6"
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
