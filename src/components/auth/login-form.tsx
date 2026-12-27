"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { signIn, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Lock, LogIn, Mail, TriangleAlert } from "lucide-react";
import { useForm } from "react-hook-form";
import { PasswordInput } from "@/components/shared/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resolvePostLoginDestination } from "@/lib/auth/redirect";
import { isAppRole } from "@/lib/auth/roles";
import { loginFormSchema, type LoginInput } from "@/lib/validations/auth";

const GENERIC_LOGIN_ERROR =
  "Incorrect email or password. Please check your details and try again.";

export function LoginForm({ callbackUrl }: { callbackUrl?: string }) {
  const router = useRouter();
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginFormSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setSubmitting(true);

    try {
      const result = await signIn("credentials", {
        redirect: false,
        email: values.email,
        password: values.password,
        callbackUrl: "/",
      });

      if (!result || !result.ok || result.error) {
        setFormError(GENERIC_LOGIN_ERROR);
        return;
      }

      const meResponse = await fetch("/api/v1/me", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });

      if (!meResponse.ok) {
        await signOut({ redirect: false }).catch(() => undefined);
        setFormError(
          "We could not finish signing you in. Please try again in a moment.",
        );
        return;
      }

      const payload = (await meResponse.json()) as {
        data?: { role?: unknown; mustChangePassword?: unknown };
      };
      const role = payload.data?.role;
      if (!isAppRole(role)) {
        await signOut({ redirect: false }).catch(() => undefined);
        setFormError("We could not determine your workspace. Contact your administrator.");
        return;
      }

      const destination = resolvePostLoginDestination(
        role,
        payload.data?.mustChangePassword === true,
        callbackUrl,
      );
      router.replace(destination);
      router.refresh();
    } catch {
      setFormError("Something went wrong while signing in. Please try again.");
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      {formError && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription className="text-destructive">{formError}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-2">
        <Label htmlFor="email">College email</Label>
        <div className="relative">
          <Mail
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@college.edu"
            autoFocus
            disabled={submitting}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "email-error" : undefined}
            className="h-11 pl-10"
            {...register("email")}
          />
        </div>
        {errors.email && (
          <p id="email-error" className="text-xs text-destructive" role="alert">
            {errors.email.message}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <PasswordInput
          id="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          disabled={submitting}
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={errors.password ? "password-error" : undefined}
          className="h-11"
          leadingIcon={<Lock className="size-4" />}
          {...register("password")}
        />
        {errors.password && (
          <p id="password-error" className="text-xs text-destructive" role="alert">
            {errors.password.message}
          </p>
        )}
      </div>

      <Button
        type="submit"
        size="lg"
        className="h-12 w-full rounded-xl text-[15px] font-semibold"
        disabled={submitting}
      >
        {submitting ? (
          <>
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            Signing in...
          </>
        ) : (
          <>
            <LogIn className="size-4" aria-hidden="true" />
            Sign in
          </>
        )}
      </Button>

      <p className="text-center text-xs leading-relaxed text-muted-foreground">
        Protected by rate limiting and account lockout after repeated failed
        attempts.
      </p>
    </form>
  );
}
