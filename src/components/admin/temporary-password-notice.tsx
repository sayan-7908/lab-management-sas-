"use client";

import * as React from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export interface IssuedTemporaryPassword {
  name: string;
  email: string;
  temporaryPassword: string;
}

export function TemporaryPasswordNotice({
  issued,
  onDismiss,
}: {
  issued: IssuedTemporaryPassword;
  onDismiss?: () => void;
}) {
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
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
          <Button type="button" size="sm" variant="outline" onClick={copy}>
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? "Copied" : "Copy"}
          </Button>
          {onDismiss && (
            <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
              Dismiss
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}
