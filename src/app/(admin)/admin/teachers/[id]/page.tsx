import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  FlaskConical,
  History,
  KeyRound,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import {
  PersonStatusForm,
  TeacherEditForm,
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
import { getTeacherDetail } from "@/server/services/admin/people";
import { listDepartments } from "@/server/services/admin/reference-data";

export const metadata: Metadata = {
  title: "Teacher profile",
};

export default async function AdminTeacherDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole("SUPER_ADMIN");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();
  const [teacher, departments] = await Promise.all([
    getTeacherDetail(parsed.data.id),
    listDepartments(),
  ]);
  if (!teacher) notFound();

  const activeAssignments = teacher.labAssignments.filter(
    (assignment) => assignment.unassignedAt === null,
  );
  const departmentOptions = departments.map((department) => ({
    id: department.id,
    code: department.code,
    name: department.name,
    isActive: department.isActive,
  }));

  return (
    <>
      <BackLink href="/admin/teachers" label="Back to teachers" />
      <PageHeader
        title={teacher.user.name}
        description={`Teacher record, lab responsibility history, and account controls for ${teacher.teacherId}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {teacher.teacherId}
            </Badge>
            <StatusBadge status={teacher.user.status} />
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserRound className="size-4 text-primary" />
                Profile overview
              </CardTitle>
              <CardDescription>
                Department affiliation and account metadata.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Full name", value: teacher.user.name },
                  { label: "Email", value: teacher.user.email },
                  { label: "Phone", value: teacher.user.phone || "Not provided" },
                  { label: "Teacher ID", value: teacher.teacherId },
                  {
                    label: "Department",
                    value: `${teacher.department.code} — ${teacher.department.name}`,
                  },
                  { label: "Designation", value: teacher.designation || "Not provided" },
                  {
                    label: "Joining date",
                    value: teacher.joiningDate
                      ? formatDateOnly(teacher.joiningDate)
                      : "Not provided",
                  },
                  {
                    label: "Active labs",
                    value:
                      activeAssignments.length > 0 ? (
                        <span className="inline-flex flex-wrap gap-x-2 gap-y-1 sm:justify-end">
                          {activeAssignments.map((assignment, index) => (
                            <span key={assignment.id}>
                              <Link
                                href={`/admin/labs/${assignment.lab.id}`}
                                className="text-primary hover:underline"
                              >
                                {assignment.lab.name} ({assignment.lab.code})
                              </Link>
                              {index < activeAssignments.length - 1 ? "," : ""}
                            </span>
                          ))}
                        </span>
                      ) : (
                        "No active lab"
                      ),
                  },
                  {
                    label: "Last sign-in",
                    value: formatDateTime(teacher.user.lastLoginAt),
                  },
                  {
                    label: "Account created",
                    value: formatDateTime(teacher.user.createdAt),
                  },
                ]}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserRound className="size-4 text-primary" />
                Edit teacher profile
              </CardTitle>
              <CardDescription>
                Update contact details and department affiliation. Lab assignment
                changes are made from the lab page.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TeacherEditForm
                teacher={{
                  id: teacher.id,
                  name: teacher.user.name,
                  email: teacher.user.email,
                  phone: teacher.user.phone,
                  teacherId: teacher.teacherId,
                  departmentId: teacher.departmentId,
                  designation: teacher.designation,
                  joiningDate: teacher.joiningDate
                    ? teacher.joiningDate.toISOString().slice(0, 10)
                    : null,
                }}
                departments={departmentOptions}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="size-4 text-primary" />
                Lab assignment history
              </CardTitle>
              <CardDescription>
                A teacher can be responsible for multiple active labs. Each lab
                keeps one active responsible teacher at a time.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {teacher.labAssignments.length === 0 ? (
                <EmptyState
                  icon={FlaskConical}
                  title="No lab assignments yet"
                  description="Assign this teacher as responsible for a lab from the lab detail page."
                />
              ) : (
                <div className="divide-y rounded-lg border">
                  {teacher.labAssignments.map((assignment) => (
                    <div key={assignment.id} className="space-y-1.5 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Link
                          href={`/admin/labs/${assignment.lab.id}`}
                          className="text-sm font-medium text-foreground hover:underline"
                        >
                          {assignment.lab.name}
                        </Link>
                        {assignment.unassignedAt === null ? (
                          <Badge variant="success">Active assignment</Badge>
                        ) : (
                          <Badge variant="muted">Ended</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono">{assignment.lab.code}</span> ·{" "}
                        Room {assignment.lab.roomNumber} ·{" "}
                        {assignment.lab.status.toLowerCase()} · capacity{" "}
                        {assignment.lab.capacity}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Assigned {formatDateTime(assignment.assignedAt)} by{" "}
                        {assignment.assignedBy.name}
                        {assignment.unassignedAt
                          ? ` · Unassigned ${formatDateTime(assignment.unassignedAt)}`
                          : ""}
                      </p>
                      {assignment.reason && (
                        <p className="text-xs text-muted-foreground">
                          Reason: {assignment.reason}
                        </p>
                      )}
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
                Deactivating a teacher with active lab responsibilities is
                blocked until those labs are reassigned.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {activeAssignments.length > 0 && (
                <Alert variant="info">
                  <AlertDescription>
                    Currently responsible for{" "}
                    {activeAssignments.map((assignment, index) => (
                      <span key={assignment.id}>
                        <Link
                          href={`/admin/labs/${assignment.lab.id}`}
                          className="font-medium text-foreground underline-offset-4 hover:underline"
                        >
                          {assignment.lab.code}
                        </Link>
                        {index < activeAssignments.length - 1 ? ", " : ""}
                      </span>
                    ))}
                    . Reassign{" "}
                    {activeAssignments.length === 1 ? "the lab" : "those labs"}{" "}
                    before deactivating or suspending this account.
                  </AlertDescription>
                </Alert>
              )}
              <PersonStatusForm
                kind="teachers"
                profileId={teacher.id}
                name={teacher.user.name}
                currentStatus={teacher.user.status}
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
              {teacher.user.mustChangePassword && (
                <Alert variant="warning">
                  <AlertDescription>
                    This account is awaiting a forced password change.
                  </AlertDescription>
                </Alert>
              )}
              <ResetPasswordButton
                userId={teacher.userId}
                name={teacher.user.name}
                email={teacher.user.email}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
