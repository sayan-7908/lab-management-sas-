"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";

export function TeachingActionButton({
  endpoint,
  method = "POST",
  body,
  label,
  confirmLabel = "Confirm this action?",
  successMessage,
  variant = "outline",
  size = "sm",
  disabled,
  title,
  promptReason = false,
  reasonRequired = true,
  reasonLabel = "Override reason",
  reasonPlaceholder = "Explain why this locked content must change (min 5 characters).",
  redirectTo,
}: {
  endpoint: string;
  method?: "DELETE" | "POST" | "PATCH" | "PUT";
  body?: unknown;
  label: React.ReactNode;
  confirmLabel?: string;
  successMessage: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  disabled?: boolean;
  title?: string;
  promptReason?: boolean;
  reasonRequired?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  redirectTo?: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [pending, setPending] = React.useState(false);

  const run = async () => {
    const trimmed = reason.trim();
    if (promptReason && reasonRequired && trimmed.length < 5) {
      toast.error("Provide an override reason of at least 5 characters.");
      return;
    }
    if (promptReason && trimmed.length > 0 && trimmed.length < 5) {
      toast.error("Override reason must be at least 5 characters.");
      return;
    }
    setPending(true);
    try {
      const payload =
        promptReason && trimmed.length > 0
          ? {
              ...(body && typeof body === "object"
                ? (body as Record<string, unknown>)
                : {}),
              overrideReason: trimmed,
            }
          : body;
      await adminApiRequest(endpoint, { method, body: payload });
      toast.success(successMessage);
      setConfirming(false);
      setReason("");
      if (redirectTo) router.push(redirectTo);
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  if (!confirming) {
    return (
      <Button
        type="button"
        size={size}
        variant={variant}
        disabled={disabled}
        title={title}
        onClick={() => setConfirming(true)}
      >
        {label}
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <TriangleAlert className="size-3.5 text-warning" />
        {confirmLabel}
      </p>
      {promptReason && (
        <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
          {reasonLabel}
          {reasonRequired ? " (required)" : " (optional)"}
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            maxLength={500}
            placeholder={reasonPlaceholder}
          />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={pending}
          onClick={() => void run()}
        >
          {pending && <LoaderCircle className="size-3.5 animate-spin" />}
          {pending ? "Working..." : "Confirm"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => {
            setConfirming(false);
            setReason("");
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
