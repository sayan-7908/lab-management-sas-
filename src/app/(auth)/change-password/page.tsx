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
      <Card className="gap-0 overflow-hidden border-border/70 p-0 shadow-card-hover">
        <div className="border-b border-border/60 bg-linear-to-br from-primary/[0.07] via-primary/[0.02] to-transparent px-6 py-6 sm:px-8 sm:py-7">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-linear-to-br from-[var(--brand-from)] via-[var(--brand-via)] to-[var(--brand-to)] text-white shadow-glow">
                <KeyRound className="size-5" aria-hidden="true" />
              </span>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {user.mustChangePassword
                  ? "Set a new password"
                  : "Change password"}
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Signed in as{" "}
                <span className="font-medium text-foreground">
                  {user.email}
                </span>
              </p>
            </div>
            <SignOutButton showIcon={false} />
          </div>
        </div>

        <div className="px-6 py-6 sm:px-8 sm:py-7">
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
        </div>
      </Card>
    </div>
  );
}
