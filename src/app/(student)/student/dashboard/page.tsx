import type { Metadata } from "next";
import Link from "next/link";
import {
  ClipboardList,
  Code2,
  FlaskConical,
  GraduationCap,
  UserRound,
} from "lucide-react";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getFirstName } from "@/lib/format";
import { requireRole } from "@/server/auth/session";
import { getStudentDashboardData } from "@/server/services/dashboard";

export const metadata: Metadata = {
  title: "Student dashboard",
};

export default async function StudentDashboardPage() {
  const user = await requireRole("STUDENT");
  const data = await getStudentDashboardData(user.id);

  return (
    <>
      <PageHeader
        title={`Welcome back, ${getFirstName(user.name)}`}
        description="Your student workspace, academic record, and upcoming lab activity."
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle className="flex items-center gap-2">
                <GraduationCap className="size-4 text-primary" />
                Academic profile
              </CardTitle>
              <CardDescription>
                Your current enrolment details from the college record.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {data.profile ? (
              <>
                <DetailList
                  items={[
                    { label: "Student ID", value: data.profile.studentId },
                    {
                      label: "Roll number",
                      value: data.profile.rollNumber || "Not provided",
                    },
                    {
                      label: "Department",
                      value: `${data.profile.department.name} (${data.profile.department.code})`,
                    },
                    {
                      label: "Current semester",
                      value: data.profile.currentSemester.label,
                    },
                    {
                      label: "Batch",
                      value: data.profile.batch
                        ? `${data.profile.batch.name} (${data.profile.batch.code})`
                        : "Not assigned",
                    },
                    {
                      label: "Admission year",
                      value: String(data.profile.admissionYear),
                    },
                  ]}
                />
                <Button asChild variant="outline" size="sm" className="mt-5">
                  <Link href="/student/profile">
                    <UserRound className="size-4" />
                    View profile
                  </Link>
                </Button>
              </>
            ) : (
              <EmptyState
                icon={GraduationCap}
                title="Student profile not set up"
                description="Your account is active, but no student record is linked to it yet. Contact your college administrator."
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="size-4 text-primary" />
              Lab enrolment
            </CardTitle>
            <CardDescription>
              The lab you are enrolled in for practical sessions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={FlaskConical}
              title="No lab enrolment yet"
              description="Lab enrolment is managed by the Super Admin. Once you are enrolled in a lab, your lab details and assignments will appear here."
            />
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
              Coding assignments published for your lab.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={ClipboardList}
              title="No assignments yet"
              description="When your teacher publishes an assignment for your lab, it will appear here with its instructions and deadline."
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Code2 className="size-4 text-primary" />
              Practice problems
            </CardTitle>
            <CardDescription>
              Solve lab problems in your browser-based coding workspace.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={Code2}
              title="Problem bank coming soon"
              description="The problem library and coding workspace will appear here once they are enabled for your account."
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
