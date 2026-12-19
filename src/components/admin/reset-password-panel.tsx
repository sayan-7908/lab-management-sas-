"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  KeyRound,
  LoaderCircle,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { formatDateTime, getInitials } from "@/lib/format";

export interface ResettableUser {
  id: string;
  name: string;
  email: string;
  role: "TEACHER" | "STUDENT";
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED";
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
}

interface IssuedPassword {
  name: string;
  email: string;
  temporaryPassword: string;
}

interface ApiSuccessPayload {
  data?: {
    userId?: string;
    email?: string;
    temporaryPassword?: string;
    mustChangePassword?: boolean;
  };
}

interface ApiErrorPayload {
  error?: { message?: string; code?: string };
}

export function ResetPasswordPanel({ users }: { users: ResettableUser[] }) {
  const router = useRouter();
  const [confirmingId, setConfirmingId] = React.useState<string | null>(null);
  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const [issued, setIssued] = React.useState<IssuedPassword | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const resetPassword = async (user: ResettableUser) => {
    setError(null);
    setIssued(null);
    setCopied(false);
    setPendingId(user.id);

    try {
      const response = await fetch("/api/v1/admin/users/reset-password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });

      let payload: ApiSuccessPayload & ApiErrorPayload | null = null;
      try {
        payload = (await response.json()) as ApiSuccessPayload & ApiErrorPayload;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        setError(
          payload?.error?.message ??
            "The password could not be reset. Please try again.",
        );
        return;
      }

      const temporaryPassword = payload?.data?.temporaryPassword;
      if (!temporaryPassword) {
        setError("The server did not return a temporary password. Please try again.");
        return;
      }

      setIssued({ name: user.name, email: user.email, temporaryPassword });
      setConfirmingId(null);
      router.refresh();
    } catch {
      setError("A network error interrupted the request. Please try again.");
    } finally {
      setPendingId(null);
    }
  };

  const copyPassword = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.temporaryPassword);
      setCopied(true);
      toast.success("Temporary password copied.");
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      toast.error("Could not copy automatically. Select and copy it manually.");
    }
  };

  return (
    <div className="space-y-4">
      {issued && (
        <Alert variant="success">
          <KeyRound />
          <AlertTitle>Temporary password issued for {issued.name}</AlertTitle>
          <AlertDescription className="w-full gap-3">
            <p>
              Share this password with{" "}
              <span className="font-medium text-foreground">{issued.email}</span>{" "}
              through a secure channel. It is shown only once, and the user must
              change it at their next sign-in. All of their existing sessions were
              signed out.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded-md border bg-background px-3 py-1.5 font-mono text-sm font-semibold tracking-wide text-foreground select-all">
                {issued.temporaryPassword}
              </code>
              <Button type="button" size="sm" variant="outline" onClick={copyPassword}>
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setIssued(null)}
              >
                Dismiss
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription className="text-destructive">{error}</AlertDescription>
        </Alert>
      )}

      {users.length === 0 ? (
        <EmptyState
          icon={UserRound}
          title="No student or teacher accounts yet"
          description="Accounts appear here once students and teachers are created. Full user management arrives in Phase 2."
        />
      ) : (
        <ul className="divide-y divide-border rounded-lg border">
          {users.map((user) => {
            const isConfirming = confirmingId === user.id;
            const isPending = pendingId === user.id;
            return (
              <li
                key={user.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                    {getInitials(user.name)}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium text-foreground">
                        {user.name}
                      </p>
                      <Badge variant="secondary">{ROLE_LABELS[user.role]}</Badge>
                      <StatusBadge status={user.status} />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {user.email}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Last sign-in: {formatDateTime(user.lastLoginAt)}
                      {user.mustChangePassword ? " · Password reset pending" : ""}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                  {isConfirming ? (
                    <>
                      <span className="text-xs text-muted-foreground">
                        Sign out all sessions?
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={isPending}
                        onClick={() => void resetPassword(user)}
                      >
                        {isPending && <LoaderCircle className="size-3.5 animate-spin" />}
                        {isPending ? "Resetting..." : "Confirm reset"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isPending}
                        onClick={() => setConfirmingId(null)}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pendingId !== null}
                      onClick={() => setConfirmingId(user.id)}
                    >
                      <KeyRound className="size-3.5" />
                      Reset password
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
