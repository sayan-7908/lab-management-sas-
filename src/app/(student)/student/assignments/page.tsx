import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, ClipboardList } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StudentProfileMissingNotice } from "@/components/student/student-notices";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { AppError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { listStudentAssignments } from "@/server/services/student/assignments";

export const metadata: Metadata = {
  title: "Assignments",
};

export default async function StudentAssignmentsPage() {
  const user = await requireRole("STUDENT");
  let data: Awaited<ReturnType<typeof listStudentAssignments>>;
  try {
    data = await listStudentAssignments(user.id);
  } catch (error) {
    if (
      error instanceof AppError &&
      error.code === "STUDENT_PROFILE_MISSING"
    ) {
      return (
        <>
          <PageHeader
            title="Assignments"
            description="Published coding assignments targeted to your lab and batch."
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
        title="Assignments"
        description="Published coding assignments targeted to your active lab enrolment and batch."
      />

      {data.assignments.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No assignments yet"
          description="When your teacher publishes an assignment for your lab and batch, it will appear here with instructions, questions, and its deadline."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.assignments.map((assignment) => (
            <Card key={assignment.id}>
              <CardHeader className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <CardTitle className="text-lg">
                    <Link
                      href={`/student/assignments/${assignment.id}`}
                      className="hover:underline"
                    >
                      {assignment.title}
                    </Link>
                  </CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    {assignment.isPastDue ? (
                      <Badge variant="warning">Past due</Badge>
                    ) : assignment.isOpen ? (
                      <Badge variant="success">Open</Badge>
                    ) : (
                      <Badge variant="info">Upcoming</Badge>
                    )}
                    {assignment.evaluation ? (
                      assignment.evaluation.marksVisible &&
                      assignment.evaluation.finalScore !== null ? (
                        <Badge variant="success">
                          Final {assignment.evaluation.finalScore}/
                          {assignment.totalPoints}
                          {assignment.evaluation.percentage !== null
                            ? ` (${assignment.evaluation.percentage}%)`
                            : ""}
                        </Badge>
                      ) : (
                        <Badge variant="info">Evaluation pending</Badge>
                      )
                    ) : null}
                    <Badge variant="outline" className="font-mono">
                      {assignment.lab.code}
                    </Badge>
                  </div>
                </div>
                <CardDescription>{assignment.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                  <p className="flex items-center gap-1.5">
                    <CalendarClock className="size-3.5" />
                    Starts {formatDateTime(assignment.startAt)}
                  </p>
                  <p className="flex items-center gap-1.5">
                    <CalendarClock className="size-3.5" />
                    Due {formatDateTime(assignment.dueAt)}
                  </p>
                  <p>
                    {assignment.questionCount} question
                    {assignment.questionCount === 1 ? "" : "s"} ·{" "}
                    {assignment.totalPoints} points
                  </p>
                  <p>
                    {assignment.allowLateSubmission
                      ? `Late allowed (${assignment.latePenaltyPercent}% penalty)`
                      : "Late submissions not allowed"}
                  </p>
                  {assignment.evaluation && (
                    <p className="sm:col-span-2">
                      {assignment.evaluation.marksVisible
                        ? `Finalized ${
                            assignment.evaluation.finalizedAt
                              ? formatDateTime(assignment.evaluation.finalizedAt)
                              : ""
                          }${
                            assignment.evaluation.feedback
                              ? ` · Feedback: ${assignment.evaluation.feedback}`
                              : ""
                          }`
                        : "Evaluation in progress — marks and feedback appear after your teacher finalizes it."}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild size="sm">
                    <Link href={`/student/assignments/${assignment.id}`}>
                      Open assignment
                    </Link>
                  </Button>
                  {assignment.evaluation && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/student/grades/${assignment.id}`}>
                        View evaluation
                      </Link>
                    </Button>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {assignment.lab.name}
                    {assignment.course
                      ? ` · ${assignment.course.code} ${assignment.course.name}`
                      : ""}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
