import type { Metadata } from "next";
import Link from "next/link";
import { GraduationCap, KeyRound } from "lucide-react";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { ProfileIdentityCard } from "@/components/shared/profile-identity-card";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireRole } from "@/server/auth/session";
import { getStudentDashboardData } from "@/server/services/dashboard";

export const metadata: Metadata = {
  title: "Student profile",
};

export default async function StudentProfilePage() {
  const user = await requireRole("STUDENT");
  const data = await getStudentDashboardData(user.id);

  return (
    <>
      <PageHeader
        title="Profile"
        description="Your account details and student record."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <ProfileIdentityCard user={user} />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GraduationCap className="size-4 text-primary" />
              Student profile
            </CardTitle>
            <CardDescription>
              Academic information maintained by the college.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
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
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Contact your college administrator if any of these details need
                  to be corrected.
                </p>
              </>
            ) : (
              <EmptyState
                icon={GraduationCap}
                title="Student profile not set up"
                description="Your account is active, but no student record is linked to it yet. Contact your college administrator."
              />
            )}

            <Button asChild variant="outline" size="sm">
              <Link href="/change-password">
                <KeyRound className="size-4" />
                Change password
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
