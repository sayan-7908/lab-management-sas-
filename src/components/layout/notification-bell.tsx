"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Topbar notification control. Shows the server-provided unread count
 * immediately and refreshes it after navigation.
 */
export function NotificationBell({ initialCount }: { initialCount: number }) {
  const pathname = usePathname();
  const [count, setCount] = React.useState(initialCount);

  React.useEffect(() => {
    let active = true;
    fetch("/api/v1/notifications/unread-count", {
      credentials: "same-origin",
      cache: "no-store",
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { data?: { unreadCount?: number } } | null) => {
        const next = payload?.data?.unreadCount;
        if (active && typeof next === "number") setCount(next);
      })
      .catch(() => {
        // Keep the last known unread count when the refresh fails.
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  const label =
    count > 0 ? `Notifications (${count} unread)` : "Notifications";

  return (
    <Button
      asChild
      variant="ghost"
      size="icon"
      className="relative rounded-xl"
      title={label}
      aria-label={label}
    >
      <Link href="/notifications">
        <Bell className="size-4" aria-hidden="true" />
        {count > 0 && (
          <span
            className="absolute top-0.5 right-0.5 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-semibold text-destructive-foreground ring-2 ring-background tabular-nums"
            aria-hidden="true"
          >
            {count > 99 ? "99+" : count}
          </span>
        )}
      </Link>
    </Button>
  );
}
