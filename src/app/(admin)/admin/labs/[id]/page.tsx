import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Archive,
  CalendarClock,
  FlaskConical,
  GraduationCap,
  Pencil,
  Users,
  UserCheck,
} from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { ConfirmActionButton } from "@/components/admin/confirm-action-button";
import {
  EnrollmentStatusForm,
  LabBatchForm,
  LabEnrollmentForm,
  ScheduleManager,
} from "@/components/admin/lab-detail-panels";
import {
  LabArchiveCard,
  LabEditForm,
  LabTeacherForm,
} from "@/components/admin/lab-forms";
import { TableHead, TableShell } from "@/components/admin/list-controls";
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
import { requireRole } from "@/server/auth/session";
import { getLabDetail } from "@/server/services/admin/labs";
import {
  listStudentOptions,
  listTeacherOptions,
} from "@/server/services/admin/people";
import { getReferenceOptions } from "@/server/services/admin/reference-data";

export const metadata: Metadata = {
  title: "Lab management",
};

export default async function AdminLabDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole("SUPER_ADMIN");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();

  const lab = await getLabDetail(parsed.data.id);
  if (!lab) notFound();

  const [options, teachers, students] = await Promise.all([
    getReferenceOptions(),
    listTeacherOptions(),
    listStudentOptions(),
  ]);

  const activeSessionId =
    options.sessions.find((session) => session.isActive)?.id ?? null;
  const activeAssignment = lab.teacherAssignments.find(
    (assignment) => assignment.unassignedAt === null,
  );
  const archived = lab.status === "ARCHIVED";

  const statusCounts = {
    ACTIVE: lab.enrollments.filter((entry) => entry.status === "ACTIVE").length,
    DROPPED: lab.enrollments.filter((entry) => entry.status === "DROPPED").length,
    COMPLETED: lab.enrollments.filter((entry) => entry.status === "COMPLETED")
      .length,
  };

  return (
    <>
      <BackLink href="/admin/labs" label="Back to labs" />
      <PageHeader
        title={lab.name}
        description={`Lab space, teacher responsibility, batch assignment, enrollments, and weekly schedule for ${lab.code}.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {lab.code}
            </Badge>
            <StatusBadge status={lab.status} />
          </div>
        }
      />

      {archived && (
        <Alert variant="warning" className="mb-6">
          <AlertDescription>
            This lab is archived. Its teacher assignment has ended and batches,
            enrollments, and schedules are read-only.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FlaskConical className="size-4 text-primary" />
                Lab overview
              </CardTitle>
              <CardDescription>
                Capacity is enforced against active enrollments per academic
                session.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Lab code", value: lab.code },
                  { label: "Room number", value: lab.roomNumber },
                  { label: "Capacity", value: String(lab.capacity) },
                  {
                    label: "Active enrollments",
                    value: `${statusCounts.ACTIVE} across all sessions`,
                  },
                  {
                    label: "Responsible teacher",
                    value: activeAssignment ? (
                      <Link
                        href={`/admin/teachers/${activeAssignment.teacher.id}`}
                        className="text-primary hover:underline"
                      >
                        {activeAssignment.teacher.user.name} (
                        {activeAssignment.teacher.teacherId})
                      </Link>
                    ) : (
                      "Unassigned"
                    ),
                  },
                  {
                    label: "Description",
                    value: lab.description || "No description provided",
                  },
                  { label: "Created", value: formatDateTime(lab.createdAt) },
                  { label: "Last updated", value: formatDateTime(lab.updatedAt) },
                ]}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Pencil className="size-4 text-primary" />
                Edit lab details
              </CardTitle>
              <CardDescription>
                Update the room, capacity, description, or lifecycle status.
                Archived labs cannot be reactivated.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <LabEditForm
                lab={{
                  id: lab.id,
                  code: lab.code,
                  name: lab.name,
                  roomNumber: lab.roomNumber,
                  capacity: lab.capacity,
                  description: lab.description,
                  status: lab.status,
                  hasTeacher: activeAssignment !== undefined,
                }}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserCheck className="size-4 text-primary" />
                Responsible teacher
              </CardTitle>
              <CardDescription>
                Every active lab must have exactly one responsible teacher, and
                each teacher can be responsible for at most one active lab.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {activeAssignment ? (
                <div className="rounded-lg border bg-muted/20 p-4">
                  <p className="text-sm font-medium text-foreground">
                    {activeAssignment.teacher.user.name}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <span className="font-mono">
                      {activeAssignment.teacher.teacherId}
                    </span>{" "}
                    · {activeAssignment.teacher.department.code} ·{" "}
                    {activeAssignment.teacher.user.email}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Assigned {formatDateTime(activeAssignment.assignedAt)} by{" "}
                    {activeAssignment.assignedBy.name}
                    {activeAssignment.reason
                      ? ` · ${activeAssignment.reason}`
                      : ""}
                  </p>
                </div>
              ) : (
                <Alert variant={lab.status === "ACTIVE" ? "destructive" : "info"}>
                  <AlertDescription>
                    {lab.status === "ACTIVE"
                      ? "This active lab has no responsible teacher. Assign one immediately; active labs require exactly one teacher."
                      : "No responsible teacher is assigned yet. Assign one before activating the lab."}
                  </AlertDescription>
                </Alert>
              )}
              <LabTeacherForm
                labId={lab.id}
                currentTeacherName={
                  activeAssignment ? activeAssignment.teacher.user.name : null
                }
                teachers={teachers}
                readOnly={archived}
              />
              {lab.teacherAssignments.some(
                (assignment) => assignment.unassignedAt !== null,
              ) && (
                <div className="space-y-2 border-t pt-4">
                  <h3 className="text-sm font-medium text-foreground">
                    Assignment history
                  </h3>
                  <div className="divide-y rounded-lg border">
                    {lab.teacherAssignments
                      .filter((assignment) => assignment.unassignedAt !== null)
                      .map((assignment) => (
                        <div key={assignment.id} className="p-3 text-xs">
                          <p className="font-medium text-foreground">
                            {assignment.teacher.user.name} (
                            {assignment.teacher.teacherId})
                          </p>
                          <p className="mt-0.5 text-muted-foreground">
                            {formatDateTime(assignment.assignedAt)} –{" "}
                            {formatDateTime(assignment.unassignedAt)}
                            {assignment.reason
                              ? ` · ${assignment.reason}`
                              : ""}
                          </p>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="size-4 text-primary" />
                Batches
              </CardTitle>
              <CardDescription>
                Attach academic batches to this lab for a session. Removing a
                batch drops the batch-sourced active enrollments it created.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {lab.batches.length === 0 ? (
                <EmptyState
                  icon={GraduationCap}
                  title="No batches assigned"
                  description="Assign a batch to organize lab enrollments by cohort."
                />
              ) : (
                <TableShell>
                  <TableHead
                    columns={[
                      "Batch",
                      "Department",
                      "Session",
                      "Assigned",
                      ...(archived ? [] : ["Actions"]),
                    ]}
                  />
                  <tbody className="divide-y">
                    {lab.batches.map((labBatch) => (
                      <tr key={labBatch.id} className="align-top">
                        <td className="px-4 py-3">
                          <Badge variant="outline" className="font-mono">
                            {labBatch.batch.code}
                          </Badge>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {labBatch.batch.name}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {labBatch.batch.department.code} —{" "}
                          {labBatch.batch.department.name}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {labBatch.academicSession.name}
                          {labBatch.academicSession.isActive ? " (active)" : ""}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {formatDateTime(labBatch.createdAt)}
                          <p className="mt-0.5">
                            by {labBatch.assignedBy.name}
                          </p>
                        </td>
                        {!archived && (
                          <td className="px-4 py-3">
                            <ConfirmActionButton
                              endpoint={`/api/v1/admin/labs/${lab.id}/batches/${labBatch.batchId}?academicSessionId=${labBatch.academicSessionId}`}
                              label="Remove"
                              variant="ghost"
                              confirmLabel="Remove batch from lab?"
                              successMessage="Batch removed from the lab."
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
              )}
              {!archived && (
                <div className="rounded-lg border bg-muted/20 p-4">
                  <h3 className="mb-3 text-sm font-medium text-foreground">
                    Assign a batch
                  </h3>
                  <LabBatchForm
                    labId={lab.id}
                    batches={options.batches}
                    sessions={options.sessions}
                    activeSessionId={activeSessionId}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="size-4 text-primary" />
                Enrollments
              </CardTitle>
              <CardDescription>
                {statusCounts.ACTIVE} active · {statusCounts.DROPPED} dropped ·{" "}
                {statusCounts.COMPLETED} completed across all sessions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {lab.enrollments.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title="No students enrolled"
                  description="Assign a batch or enroll an eligible student manually."
                />
              ) : (
                <TableShell>
                  <TableHead
                    columns={[
                      "Student",
                      "Batch",
                      "Session",
                      "Source",
                      "Enrolled",
                      archived ? "Status" : "Status / Actions",
                    ]}
                  />
                  <tbody className="divide-y">
                    {lab.enrollments.map((enrollment) => (
                      <tr key={enrollment.id} className="align-top">
                        <td className="px-4 py-3">
                          <Link
                            href={`/admin/students/${enrollment.student.id}`}
                            className="text-sm font-medium text-foreground hover:underline"
                          >
                            {enrollment.student.user.name}
                          </Link>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {enrollment.student.user.email}
                          </p>
                          <div className="mt-1 flex items-center gap-1.5">
                            <Badge variant="outline" className="font-mono">
                              {enrollment.student.studentId}
                            </Badge>
                            <StatusBadge
                              status={enrollment.student.user.status}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {enrollment.batch.code}
                          <p className="mt-0.5">{enrollment.batch.name}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {enrollment.academicSession.name}
                          {enrollment.academicSession.isActive
                            ? " (active)"
                            : ""}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={enrollment.source} />
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {formatDateTime(enrollment.enrolledAt)}
                          {enrollment.droppedAt && (
                            <p className="mt-0.5">
                              Closed {formatDateTime(enrollment.droppedAt)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <EnrollmentStatusForm
                            labId={lab.id}
                            enrollmentId={enrollment.id}
                            currentStatus={enrollment.status}
                            readOnly={archived}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
              )}
              {!archived && (
                <div className="rounded-lg border bg-muted/20 p-4">
                  <h3 className="mb-3 text-sm font-medium text-foreground">
                    Enroll a student manually
                  </h3>
                  <LabEnrollmentForm
                    labId={lab.id}
                    students={students}
                    sessions={options.sessions}
                    activeSessionId={activeSessionId}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarClock className="size-4 text-primary" />
                Weekly schedule
              </CardTitle>
              <CardDescription>
                Time slots are scoped to the lab and academic session. Active
                slots for the same lab and day cannot overlap.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScheduleManager
                labId={lab.id}
                schedules={lab.schedules.map((schedule) => ({
                  id: schedule.id,
                  dayOfWeek: schedule.dayOfWeek,
                  startTime: schedule.startTime,
                  endTime: schedule.endTime,
                  room: schedule.room,
                  isActive: schedule.isActive,
                  batch: schedule.batch,
                  course: schedule.course,
                  academicSession: schedule.academicSession,
                }))}
                batches={options.batches}
                courses={options.courses.map((course) => ({
                  id: course.id,
                  code: course.code,
                  name: course.name,
                }))}
                sessions={options.sessions}
                activeSessionId={activeSessionId}
                readOnly={archived}
              />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Archive className="size-4 text-primary" />
                Lab lifecycle
              </CardTitle>
              <CardDescription>
                Archive a lab when it is retired from service.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <LabArchiveCard labId={lab.id} status={lab.status} />
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
