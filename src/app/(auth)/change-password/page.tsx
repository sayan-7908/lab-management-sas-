import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { ChangePasswordForm } from "@/components/auth/change-password-form";
import { SignOutButton } from "@/components/shared/sign-out-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { requireSessionForPasswordChange } from "@/server/auth/session";

export const metadata: Metadata = {
  title: "Change password",
};

export const dynamic = "force-dynamic";

export default async function ChangePasswordPage() {
  const user = await requireSessionForPasswordChange();

  return (
    <div className="space-y-5">
      <Card className="gap-0 p-6 shadow-lg shadow-black/[0.04] sm:p-8">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {user.mustChangePassword ? "Set a new password" : "Change password"}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Signed in as <span className="font-medium text-foreground">{user.email}</span>
            </p>
          </div>
          <SignOutButton showIcon={false} />
        </div>

        {user.mustChangePassword && (
          <Alert variant="warning" className="mb-5">
            <KeyRound />
            <AlertTitle>Password update required</AlertTitle>
            <AlertDescription>
              You are using a temporary password. Choose a new password to
              continue to your workspace. All existing sessions will be signed
              out.
            </AlertDescription>
          </Alert>
        )}

        <ChangePasswordForm />
      </Card>
    </div>
  );
}
