"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";

export function ConfirmActionButton({
  endpoint,
  method = "DELETE",
  body,
  label,
  confirmLabel = "Confirm",
  successMessage,
  variant = "outline",
  size = "sm",
  disabled,
  title,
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
}) {
  const router = useRouter();
  const [confirming, setConfirming] = React.useState(false);
  const [pending, setPending] = React.useState(false);

  const run = async () => {
    setPending(true);
    try {
      await adminApiRequest(endpoint, { method, body });
      toast.success(successMessage);
      setConfirming(false);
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
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <TriangleAlert className="size-3.5 text-warning" />
        {confirmLabel}
      </span>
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
        onClick={() => setConfirming(false)}
      >
        Cancel
      </Button>
    </span>
  );
}
