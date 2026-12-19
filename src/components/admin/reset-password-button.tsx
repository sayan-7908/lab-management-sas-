"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { KeyRound, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import {
  TemporaryPasswordNotice,
  type IssuedTemporaryPassword,
} from "@/components/admin/temporary-password-notice";
import { Button } from "@/components/ui/button";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";

interface ResetResponse {
  temporaryPassword: string;
  email?: string;
}

export function ResetPasswordButton({
  userId,
  name,
  email,
}: {
  userId: string;
  name: string;
  email: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [issued, setIssued] = React.useState<IssuedTemporaryPassword | null>(
    null,
  );

  const reset = async () => {
    setPending(true);
    try {
      const result = await adminApiRequest<ResetResponse>(
        "/api/v1/admin/users/reset-password",
        { method: "POST", body: { userId } },
      );
      setIssued({
        name,
        email: result.email ?? email,
        temporaryPassword: result.temporaryPassword,
      });
      setConfirming(false);
      toast.success("Temporary password issued.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="space-y-3">
      {issued && (
        <TemporaryPasswordNotice issued={issued} onDismiss={() => setIssued(null)} />
      )}
      {!confirming ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setConfirming(true)}
        >
          <KeyRound className="size-3.5" />
          Reset password
        </Button>
      ) : (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3">
          <span className="text-xs text-muted-foreground">
            Sign out all sessions and issue a temporary password?
          </span>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={pending}
            onClick={() => void reset()}
          >
            {pending && <LoaderCircle className="size-3.5 animate-spin" />}
            {pending ? "Resetting..." : "Confirm reset"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}
