import type { Metadata } from "next";
import Link from "next/link";
import {
  BookOpen,
  ClipboardList,
  FlaskConical,
  GraduationCap,
  UserRound,
} from "lucide-react";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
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
import {
  formatDate,
  formatDateTime,
  getFirstName,
} from "@/lib/format";
import { requireRole } from "@/server/auth/session";
import { getTeacherDashboardData } from "@/server/services/dashboard";

export const metadata: Metadata = {
  title: "Teacher dashboard",
};

export default async function TeacherDashboardPage() {
  const user = await requireRole("TEACHER");
  const data = await getTeacherDashboardData(user.id);

  return (
    <>
      <PageHeader
        title={`Welcome back, ${getFirstName(user.name)}`}
        description="Your faculty profile and lab responsibility from the college database."
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle className="flex items-center gap-2">
                <FlaskConical className="size-4 text-primary" />
                Your assigned lab
              </CardTitle>
              <CardDescription>
                Each teacher is responsible for at most one active lab.
              </CardDescription>
            </div>
            {data.assignment && (
              <StatusBadge status={data.assignment.lab.status} />
            )}
          </CardHeader>
          <CardContent>
            {data.assignment ? (
              <div className="space-y-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold tracking-tight text-foreground">
                      {data.assignment.lab.name}
                    </h2>
                    <Badge variant="outline" className="font-mono">
                      {data.assignment.lab.code}
                    </Badge>
                  </div>
                  {data.assignment.lab.description && (
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {data.assignment.lab.description}
                    </p>
                  )}
                </div>

                <DetailList
                  items={[
                    { label: "Room", value: data.assignment.lab.roomNumber },
                    {
                      label: "Capacity",
                      value: `${data.assignment.lab.capacity} students`,
                    },
                    {
                      label: "Responsible teacher since",
                      value: formatDate(data.assignment.assignedAt),
                    },
                    {
                      label: "Assigned by",
                      value: data.assignment.assignedByName,
                    },
                  ]}
                />

                <p className="rounded-lg border border-dashed bg-muted/30 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
                  Lab rosters, assignments, and submissions for this lab arrive in
                  Phase 3. Assigned on {formatDateTime(data.assignment.assignedAt)}.
                </p>
              </div>
            ) : (
              <EmptyState
                icon={FlaskConical}
                title="No lab assigned yet"
                description="When the Super Admin assigns you as the responsible teacher of a lab, it will appear here with its room, capacity, and status."
                />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GraduationCap className="size-4 text-primary" />
              Faculty profile
            </CardTitle>
            <CardDescription>Your academic staff record.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.profile ? (
              <>
                <DetailList
                  items={[
                    { label: "Teacher ID", value: data.profile.teacherId },
                    {
                      label: "Designation",
                      value: data.profile.designation || "Not provided",
                    },
                    {
                      label: "Department",
                      value: `${data.profile.department.name} (${data.profile.department.code})`,
                    },
                  ]}
                />
                <Button asChild variant="outline" size="sm" className="mt-5">
                  <Link href="/teacher/profile">
                    <UserRound className="size-4" />
                    View profile
                  </Link>
                </Button>
              </>
            ) : (
              <EmptyState
                icon={GraduationCap}
                title="Faculty profile not set up"
                description="Your account is active, but no teacher record is linked to it yet. Contact your college administrator."
              />
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ClipboardList className="size-4 text-primary" />
              Assignments
            </CardTitle>
            <CardDescription>
              Coding assignments for your lab will appear here.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={ClipboardList}
              title="No assignments yet"
              description="Assignment authoring, question banks, and deadlines are part of Phase 3. Once published for your lab, they will be listed here."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="size-4 text-primary" />
              Student progress
            </CardTitle>
            <CardDescription>
              Submission and progress tracking for your lab.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={BookOpen}
              title="Nothing to review yet"
              description="Student rosters, submissions, and evaluation tools arrive in Phase 3. Only students enrolled in your lab will be visible."
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
