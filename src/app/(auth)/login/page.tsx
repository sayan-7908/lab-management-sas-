import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CircleCheck, Info, LogIn, ShieldCheck } from "lucide-react";
import { LoginForm } from "@/components/auth/login-form";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { ROLE_HOME_PATH } from "@/lib/auth/roles";
import { getCurrentUser } from "@/server/auth/session";

export const metadata: Metadata = {
  title: "Sign in",
};

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function readParam(
  params: Record<string, string | string[] | undefined>,
  key: string,
): string | undefined {
  const value = params[key];
  return typeof value === "string" ? value : undefined;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;

  // Validate the session against PostgreSQL rather than trusting the JWT alone,
  // so revoked or stale cookies can never cause a redirect loop.
  const user = await getCurrentUser();
  if (user) {
    redirect(user.mustChangePassword ? "/change-password" : ROLE_HOME_PATH[user.role]);
  }

  const callbackUrl = readParam(params, "callbackUrl");
  const passwordChanged = readParam(params, "passwordChanged") === "1";
  const loggedOut = readParam(params, "loggedOut") === "1";
  const authError = readParam(params, "error");

  return (
    <div className="space-y-5">
      <Card className="gap-0 overflow-hidden border-border/70 p-0 shadow-card-hover">
        <div className="border-b border-border/60 bg-linear-to-br from-primary/[0.07] via-primary/[0.02] to-transparent px-6 py-6 sm:px-8 sm:py-7">
          <span className="mb-4 flex size-11 items-center justify-center rounded-2xl bg-linear-to-br from-[var(--brand-from)] via-[var(--brand-via)] to-[var(--brand-to)] text-white shadow-glow">
            <LogIn className="size-5" aria-hidden="true" />
          </span>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Welcome back
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            Sign in with your college email to open your workspace.
          </p>
        </div>

        <div className="px-6 py-6 sm:px-8 sm:py-7">
          {passwordChanged && (
            <Alert variant="success" className="mb-5">
              <CircleCheck />
              <AlertTitle>Password updated</AlertTitle>
              <AlertDescription>
                Your password was changed successfully. Sign in with your new
                password to continue.
              </AlertDescription>
            </Alert>
          )}

          {!passwordChanged && loggedOut && (
            <Alert variant="info" className="mb-5">
              <Info />
              <AlertTitle>Signed out</AlertTitle>
              <AlertDescription>
                You have been signed out securely.
              </AlertDescription>
            </Alert>
          )}

          {!passwordChanged && !loggedOut && authError && (
            <Alert variant="warning" className="mb-5">
              <Info />
              <AlertTitle>Sign-in not completed</AlertTitle>
              <AlertDescription>
                Your sign-in attempt could not be completed. Please try again.
              </AlertDescription>
            </Alert>
          )}

          <LoginForm callbackUrl={callbackUrl} />
        </div>
      </Card>

      <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-card/60 px-4 py-3 text-xs leading-relaxed text-muted-foreground backdrop-blur-sm">
        <ShieldCheck
          className="mt-0.5 size-4 shrink-0 text-primary"
          aria-hidden="true"
        />
        <p>
          Accounts are issued by your college. If you cannot access your
          account, contact your department administrator.
        </p>
      </div>
    </div>
  );
}
