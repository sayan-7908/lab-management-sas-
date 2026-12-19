"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { KeyRound, LoaderCircle, ShieldCheck, TriangleAlert } from "lucide-react";
import { useForm } from "react-hook-form";
import { PasswordInput } from "@/components/shared/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  changePasswordFormSchema,
  type ChangePasswordFormInput,
} from "@/lib/validations/auth";

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    details?: Array<{ path?: string; message?: string }>;
  };
}

const PASSWORD_RULES = [
  "12 to 128 characters",
  "At least one uppercase and one lowercase letter",
  "At least one number",
  "At least one special character",
];

export function ChangePasswordForm() {
  const router = useRouter();
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ChangePasswordFormInput>({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setSubmitting(true);

    try {
      const response = await fetch("/api/v1/me/password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: values.currentPassword,
          newPassword: values.newPassword,
        }),
      });

      let payload: ApiErrorPayload | null = null;
      try {
        payload = (await response.json()) as ApiErrorPayload;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const code = payload?.error?.code;
        const message =
          payload?.error?.message ??
          "Your password could not be changed. Please try again.";

        if (code === "CURRENT_PASSWORD_INCORRECT") {
          setError("currentPassword", { type: "server", message });
          return;
        }

        if (code === "VALIDATION_ERROR" && Array.isArray(payload?.error?.details)) {
          let mapped = false;
          for (const detail of payload.error.details) {
            if (detail.path === "newPassword" && detail.message) {
              setError("newPassword", { type: "server", message: detail.message });
              mapped = true;
            } else if (detail.path === "currentPassword" && detail.message) {
              setError("currentPassword", { type: "server", message: detail.message });
              mapped = true;
            }
          }
          if (mapped) return;
        }

        if (response.status === 401) {
          router.replace("/login");
          router.refresh();
          return;
        }

        setFormError(message);
        return;
      }

      // The server incremented sessionVersion, invalidating this token. Clear
      // the cookie and require a fresh sign-in with the new password.
      await signOut({ redirect: false }).catch(() => undefined);
      router.replace("/login?passwordChanged=1");
      router.refresh();
    } catch {
      setFormError("A network error interrupted the request. Please try again.");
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
        <Label htmlFor="currentPassword">Current password</Label>
        <PasswordInput
          id="currentPassword"
          autoComplete="current-password"
          placeholder="Enter your current or temporary password"
          autoFocus
          disabled={submitting}
          aria-invalid={errors.currentPassword ? true : undefined}
          aria-describedby={
            errors.currentPassword ? "currentPassword-error" : undefined
          }
          {...register("currentPassword")}
        />
        {errors.currentPassword && (
          <p
            id="currentPassword-error"
            className="text-xs text-destructive"
            role="alert"
          >
            {errors.currentPassword.message}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="newPassword">New password</Label>
        <PasswordInput
          id="newPassword"
          autoComplete="new-password"
          placeholder="Choose a strong new password"
          disabled={submitting}
          aria-invalid={errors.newPassword ? true : undefined}
          aria-describedby={
            errors.newPassword ? "newPassword-error" : "newPassword-hint"
          }
          {...register("newPassword")}
        />
        {errors.newPassword ? (
          <p id="newPassword-error" className="text-xs text-destructive" role="alert">
            {errors.newPassword.message}
          </p>
        ) : (
          <ul
            id="newPassword-hint"
            className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2"
          >
            {PASSWORD_RULES.map((rule) => (
              <li key={rule} className="flex items-center gap-1.5">
                <span className="size-1 rounded-full bg-primary" aria-hidden="true" />
                {rule}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="confirmPassword">Confirm new password</Label>
        <PasswordInput
          id="confirmPassword"
          autoComplete="new-password"
          placeholder="Re-enter your new password"
          disabled={submitting}
          aria-invalid={errors.confirmPassword ? true : undefined}
          aria-describedby={
            errors.confirmPassword ? "confirmPassword-error" : undefined
          }
          {...register("confirmPassword")}
        />
        {errors.confirmPassword && (
          <p
            id="confirmPassword-error"
            className="text-xs text-destructive"
            role="alert"
          >
            {errors.confirmPassword.message}
          </p>
        )}
      </div>

      <Button type="submit" size="lg" className="w-full" disabled={submitting}>
        {submitting ? (
          <>
            <LoaderCircle className="size-4 animate-spin" />
            Updating password...
          </>
        ) : (
          <>
            <KeyRound className="size-4" />
            Update password
          </>
        )}
      </Button>

      <div className="flex items-start gap-2.5 text-xs leading-relaxed text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
        <p>
          Changing your password signs out every active session, including this
          device. You will sign in again with your new password.
        </p>
      </div>
    </form>
  );
}
