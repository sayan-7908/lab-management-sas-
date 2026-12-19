import type { Metadata } from "next";
import Link from "next/link";
import { KeyRound, ShieldCheck } from "lucide-react";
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

export const metadata: Metadata = {
  title: "Admin profile",
};

export default async function AdminProfilePage() {
  const user = await requireRole("SUPER_ADMIN");

  return (
    <>
      <PageHeader
        title="Profile"
        description="Your super admin account details and security controls."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <ProfileIdentityCard user={user} />

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" />
              Security &amp; access
            </CardTitle>
            <CardDescription>
              Password and session controls for your administrator account.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="rounded-lg border bg-muted/30 p-4">
              <p className="text-sm font-medium text-foreground">
                Session security
              </p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                Your session is validated against the database on every request.
                Changing your password signs out every active session, including
                this device, and requires signing in again.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">
                Password reset policy
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Administrator-issued temporary passwords are shown once, require
                a password change at next sign-in, and cannot be issued for other
                super admin accounts.
              </p>
            </div>

            <Button asChild variant="outline">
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
