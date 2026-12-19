"use client";

import * as React from "react";
import { signOut } from "next-auth/react";
import { LogOut } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";

export function SignOutButton({
  callbackUrl = "/login?loggedOut=1",
  label = "Sign out",
  variant = "outline",
  size = "sm",
  showIcon = true,
}: {
  callbackUrl?: string;
  label?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  showIcon?: boolean;
}) {
  const [signingOut, setSigningOut] = React.useState(false);

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={signingOut}
      onClick={async () => {
        setSigningOut(true);
        try {
          await signOut({ callbackUrl });
        } catch {
          setSigningOut(false);
        }
      }}
    >
      {showIcon && <LogOut className="size-4" />}
      {signingOut ? "Signing out..." : label}
    </Button>
  );
}
