"use client";

import * as React from "react";
import Link from "next/link";
import { signOut } from "next-auth/react";
import { ChevronDown, KeyRound, LogOut, UserRound } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ROLE_LABELS,
  ROLE_PROFILE_PATH,
  type AppRole,
} from "@/lib/auth/roles";
import { getInitials } from "@/lib/format";

export interface UserMenuUser {
  id: string;
  name: string;
  email: string;
  role: AppRole;
}

export function UserMenu({ user }: { user: UserMenuUser }) {
  const [signingOut, setSigningOut] = React.useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut({ callbackUrl: "/login?loggedOut=1" });
    } catch {
      setSigningOut(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="h-10 gap-2 rounded-full border border-transparent px-1.5 hover:border-border/70 hover:bg-accent/60 sm:pr-3"
        >
          <Avatar className="size-8 ring-2 ring-primary/15 ring-offset-1 ring-offset-background">
            <AvatarFallback>{getInitials(user.name)}</AvatarFallback>
          </Avatar>
          <span className="hidden flex-col items-start leading-none md:flex">
            <span className="max-w-36 truncate text-sm font-medium">
              {user.name}
            </span>
            <span className="mt-1 text-[11px] text-muted-foreground">
              {ROLE_LABELS[user.role]}
            </span>
          </span>
          <span className="sr-only">{user.name} — open account menu</span>
          <ChevronDown
            className="hidden size-3.5 text-muted-foreground md:block"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-64 rounded-xl border-border/80 p-1.5 shadow-xl"
      >
        <DropdownMenuLabel className="flex flex-col gap-1.5 p-2 font-normal">
          <span className="text-sm font-semibold text-foreground">
            {user.name}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {user.email}
          </span>
          <Badge variant="secondary" className="mt-1 w-fit">
            {ROLE_LABELS[user.role]}
          </Badge>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={ROLE_PROFILE_PATH[user.role]} className="cursor-pointer">
            <UserRound className="size-4" />
            Profile
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/change-password" className="cursor-pointer">
            <KeyRound className="size-4" />
            Change password
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          disabled={signingOut}
          onSelect={(event) => {
            event.preventDefault();
            void handleSignOut();
          }}
        >
          <LogOut className="size-4" />
          {signingOut ? "Signing out..." : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
