import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarClock,
  FlaskConical,
  GraduationCap,
  UserCheck,
  Users,
} from "lucide-react";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import {
  ArchivedLabNotice,
  NoActiveLabNotice,
} from "@/components/teaching/teacher-no-lab";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime, formatDayOfWeek } from "@/lib/format";
import { requireRole } from "@/server/auth/session";
import { getTeacherLabOverview } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "My Lab",
};

export default async function TeacherLabPage() {
  const user = await requireRole("TEACHER");
  const data = await getTeacherLabOverview(user.id);

  if (!data) {
    return (
      <>
        <PageHeader
          title="My Lab"
          description="Your selected lab details, batches, enrollments, and weekly schedule."
        />
        <NoActiveLabNotice />
      </>
    );
  }

  const { lab } = data.scope;
  const active = lab.status === "ACTIVE";

  return (
    <>
      <PageHeader
        title="My Lab"
        description={`Lab details, roster, batches, and schedule for ${lab.name}. Lab setup is managed by the Super Admin.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {lab.code}
            </Badge>
            <StatusBadge status={lab.status} />
          </div>
        }
      />

      <div className="space-y-6">
        {!active && <ArchivedLabNotice labName={lab.name} />}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Active students"
            value={data.enrollmentCounts.ACTIVE}
            hint={`${data.enrollmentCounts.DROPPED} dropped · ${data.enrollmentCounts.COMPLETED} completed`}
            icon={Users}
          />
          <StatCard
            label="Lab batches"
            value={data.batches.length}
            hint="Batches linked to this lab across sessions"
            icon={GraduationCap}
          />
          <StatCard
            label="Weekly slots"
            value={data.schedules.filter((slot) => slot.isActive).length}
            hint={`${data.schedules.length} total scheduled slots`}
            icon={CalendarClock}
          />
          <StatCard
            label="Capacity"
            value={lab.capacity}
            hint={`Room ${lab.roomNumber}`}
            icon={FlaskConical}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FlaskConical className="size-4 text-primary" />
                Lab overview
              </CardTitle>
              <CardDescription>
                Live lab record managed by college administration.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Lab code", value: lab.code },
                  { label: "Lab name", value: lab.name },
                  { label: "Room number", value: lab.roomNumber },
                  { label: "Capacity", value: `${lab.capacity} students` },
                  {
                    label: "Description",
                    value: lab.description || "No description provided",
                  },
                ]}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserCheck className="size-4 text-primary" />
                Teacher responsibility
              </CardTitle>
              <CardDescription>
                Active responsibility record for this lab.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.teacherAssignment ? (
                <DetailList
                  items={[
                    {
                      label: "Teacher",
                      value: data.teacherAssignment.teacher.user.name,
                    },
                    {
                      label: "Teacher ID",
                      value: data.teacherAssignment.teacher.teacherId,
                    },
                    {
                      label: "Department",
                      value: `${data.teacherAssignment.teacher.department.code} — ${data.teacherAssignment.teacher.department.name}`,
                    },
                    {
                      label: "Assigned since",
                      value: formatDateTime(data.teacherAssignment.assignedAt),
                    },
                    {
                      label: "Assigned by",
                      value: data.teacherAssignment.assignedBy.name,
                    },
                    {
                      label: "Reason",
                      value: data.teacherAssignment.reason || "Not recorded",
                    },
                  ]}
                />
              ) : (
                <EmptyState
                  icon={UserCheck}
                  title="Responsibility record unavailable"
                  description="Ask a Super Admin to verify the lab teacher assignment."
                  className="py-6"
                />
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="size-4 text-primary" />
                Batches
              </CardTitle>
              <CardDescription>
                Batches attached to this lab organize rosters and assignment
                targeting.
              </CardDescription>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/teacher/students">View students</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {data.batches.length === 0 ? (
              <EmptyState
                icon={GraduationCap}
                title="No batches linked"
                description="Assignments created for this lab will target the whole lab until a Super Admin attaches batches."
                className="py-6"
              />
            ) : (
              <TableShell>
                <TableHead
                  columns={["Batch", "Department", "Academic session", "Linked"]}
                />
                <tbody className="divide-y">
                  {data.batches.map((entry) => (
                    <tr key={entry.id} className="align-top">
                      <td className="px-4 py-3">
                        <Badge variant="outline" className="font-mono">
                          {entry.batch.code}
                        </Badge>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {entry.batch.name}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {entry.batch.department.code} —{" "}
                        {entry.batch.department.name}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {entry.academicSession.name}
                        {entry.academicSession.isActive ? " (active)" : ""}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {formatDateTime(entry.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CalendarClock className="size-4 text-primary" />
                Weekly schedule
              </CardTitle>
              <CardDescription>
                Scheduled lab slots for this lab.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.schedules.length === 0 ? (
                <EmptyState
                  icon={CalendarClock}
                  title="No schedule slots"
                  description="The Super Admin has not scheduled weekly lab slots for this lab yet."
                  className="py-6"
                />
              ) : (
                <div className="divide-y rounded-lg border">
                  {data.schedules.map((slot) => (
                    <div key={slot.id} className="p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-medium text-foreground">
                          {formatDayOfWeek(slot.dayOfWeek)} · {slot.startTime} –{" "}
                          {slot.endTime}
                        </p>
                        <StatusBadge status={slot.isActive ? "ACTIVE" : "INACTIVE"} />
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {slot.course
                          ? `${slot.course.code} — ${slot.course.name}`
                          : "No course linked"}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {slot.batch
                          ? `${slot.batch.code} — ${slot.batch.name}`
                          : "Whole lab"}{" "}
                        · Room {slot.room || lab.roomNumber} ·{" "}
                        {slot.academicSession.name}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="size-4 text-primary" />
                Roster summary
              </CardTitle>
              <CardDescription>
                Enrollment counts for this lab. Full roster details are available
                in the Students workspace.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <DetailList
                items={[
                  {
                    label: "Active enrollments",
                    value: data.enrollmentCounts.ACTIVE,
                  },
                  {
                    label: "Dropped enrollments",
                    value: data.enrollmentCounts.DROPPED,
                  },
                  {
                    label: "Completed enrollments",
                    value: data.enrollmentCounts.COMPLETED,
                  },
                ]}
              />
              <Button asChild size="sm" variant="outline">
                <Link href="/teacher/students">Open student roster</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
