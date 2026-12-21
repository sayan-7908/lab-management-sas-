import type { Metadata } from "next";
import { CalendarClock, FlaskConical, UserRound } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StudentProfileMissingNotice } from "@/components/student/student-notices";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDayOfWeek } from "@/lib/format";
import { AppError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getStudentLabs } from "@/server/services/student/workspace";

export const metadata: Metadata = {
  title: "Labs",
};

export default async function StudentLabsPage() {
  const user = await requireRole("STUDENT");
  let data: Awaited<ReturnType<typeof getStudentLabs>>;
  try {
    data = await getStudentLabs(user.id);
  } catch (error) {
    if (
      error instanceof AppError &&
      error.code === "STUDENT_PROFILE_MISSING"
    ) {
      return (
        <>
          <PageHeader
            title="Labs"
            description="Your active lab enrolments, batches, and schedules."
          />
          <StudentProfileMissingNotice />
        </>
      );
    }
    throw error;
  }

  return (
    <>
      <PageHeader
        title="Labs"
        description="Active lab enrolments, assigned teachers, and weekly practical schedules."
      />

      {data.labs.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title="No lab enrolment yet"
          description="Lab enrolment is managed by the Super Admin. Once you are enrolled in a lab, its details, teacher, and schedule will appear here."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {data.labs.map((lab) => (
            <Card key={`${lab.id}-${lab.batch.id}`}>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <FlaskConical className="size-4 text-primary" />
                    {lab.name}
                  </CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="font-mono">
                      {lab.code}
                    </Badge>
                    {lab.academicSession.isActive ? (
                      <Badge variant="success">Active session</Badge>
                    ) : (
                      <Badge variant="muted">{lab.academicSession.name}</Badge>
                    )}
                  </div>
                </div>
                <CardDescription>
                  {lab.description ??
                    "Lab details from your active enrolment record."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">Batch</dt>
                    <dd className="mt-1 font-medium text-foreground">
                      {lab.batch.name} ({lab.batch.code})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">
                      Academic session
                    </dt>
                    <dd className="mt-1 font-medium text-foreground">
                      {lab.academicSession.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Room</dt>
                    <dd className="mt-1 font-medium text-foreground">
                      {lab.roomNumber}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Teacher</dt>
                    <dd className="mt-1 flex items-center gap-1.5 font-medium text-foreground">
                      <UserRound className="size-3.5 text-muted-foreground" />
                      {lab.teacherName ?? "Not assigned"}
                    </dd>
                  </div>
                </dl>

                <div>
                  <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <CalendarClock className="size-4 text-primary" />
                    Weekly schedule
                  </h3>
                  {lab.schedules.length === 0 ? (
                    <p className="mt-2 rounded-lg border border-dashed bg-muted/30 px-3 py-3 text-xs text-muted-foreground">
                      No active schedule is published for your batch yet.
                    </p>
                  ) : (
                    <div className="mt-2 divide-y rounded-lg border">
                      {lab.schedules.map((schedule) => (
                        <div
                          key={schedule.id}
                          className="flex flex-col gap-1 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div>
                            <p className="font-medium text-foreground">
                              {formatDayOfWeek(schedule.dayOfWeek)} ·{" "}
                              {schedule.startTime}–{schedule.endTime}
                            </p>
                            <p className="text-muted-foreground">
                              {schedule.course
                                ? `${schedule.course.code} — ${schedule.course.name}`
                                : "Lab session"}
                              {schedule.batch
                                ? ` · ${schedule.batch.code}`
                                : " · Whole lab"}
                            </p>
                          </div>
                          <span className="text-muted-foreground">
                            Room {schedule.room ?? lab.roomNumber}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
