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
import { getTeacherDashboardData } from "@/server/services/dashboard";

export const metadata: Metadata = {
  title: "Teacher profile",
};

export default async function TeacherProfilePage() {
  const user = await requireRole("TEACHER");
  const data = await getTeacherDashboardData(user.id);

  return (
    <>
      <PageHeader
        title="Profile"
        description="Your account details and faculty record."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <ProfileIdentityCard user={user} />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GraduationCap className="size-4 text-primary" />
              Faculty profile
            </CardTitle>
            <CardDescription>
              Academic staff information maintained by the college.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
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
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Contact your college administrator if any of these details need
                  to be corrected.
                </p>
              </>
            ) : (
              <EmptyState
                icon={GraduationCap}
                title="Faculty profile not set up"
                description="Your account is active, but no teacher record is linked to it yet. Contact your college administrator."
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
