import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowUpRight,
  Bell,
  BellRing,
  CheckCheck,
  Megaphone,
  TriangleAlert,
} from "lucide-react";
import {
  MarkAllNotificationsReadButton,
  MarkNotificationReadButton,
} from "@/components/notifications/notification-actions";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Pagination } from "@/components/admin/list-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { isInternalRelativeLink } from "@/lib/notifications";
import { parseQueryParams } from "@/lib/query";
import { notificationListQuerySchema } from "@/lib/validations/engagement";
import { requireUser } from "@/server/auth/session";
import { listNotifications } from "@/server/services/notifications";

export const metadata: Metadata = {
  title: "Notifications",
};

const TYPE_META: Record<
  string,
  {
    label: string;
    variant: "default" | "info" | "success" | "warning" | "outline";
  }
> = {
  DEADLINE: { label: "Deadline", variant: "warning" },
  ANNOUNCEMENT: { label: "Announcement", variant: "info" },
  GRADE: { label: "Grade", variant: "success" },
  SUBMISSION: { label: "Submission", variant: "default" },
  SYSTEM: { label: "System", variant: "outline" },
};

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const query = parseQueryParams(
    notificationListQuerySchema,
    await searchParams,
  );
  const result = await listNotifications(user.id, query);
  const filters = { unreadOnly: query.unreadOnly ? "true" : undefined };

  return (
    <>
      <PageHeader
        title="Notifications"
        description="In-app deadline reminders, announcement fan-out, and system notices for your account."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={result.unreadCount > 0 ? "warning" : "outline"}>
              {result.unreadCount} unread
            </Badge>
            <MarkAllNotificationsReadButton unreadCount={result.unreadCount} />
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button
          asChild
          size="sm"
          variant={query.unreadOnly ? "outline" : "default"}
          className="h-8"
        >
          <Link href="/notifications">All</Link>
        </Button>
        <Button
          asChild
          size="sm"
          variant={query.unreadOnly ? "default" : "outline"}
          className="h-8"
        >
          <Link href="/notifications?unreadOnly=true">
            Unread
            <span className="ml-1 tabular-nums">({result.unreadCount})</span>
          </Link>
        </Button>
      </div>

      {result.items.length === 0 ? (
        <EmptyState
          icon={query.unreadOnly ? CheckCheck : Bell}
          title={
            query.unreadOnly
              ? "No unread notifications"
              : "No notifications yet"
          }
          description={
            query.unreadOnly
              ? "You are caught up. Switch to All to review earlier notices."
              : "Announcement fan-out and deadline reminders will appear here when they target your account."
          }
        />
      ) : (
        <div className="space-y-3">
          {result.items.map((item) => {
            const meta = TYPE_META[item.type] ?? {
              label: item.type,
              variant: "outline" as const,
            };
            const link =
              item.link && isInternalRelativeLink(item.link)
                ? item.link
                : null;
            return (
              <Card
                key={item.id}
                className={item.read ? undefined : "border-primary/30 bg-primary/5"}
              >
                <CardHeader className="gap-2 pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {!item.read && (
                        <span
                          className="size-2 shrink-0 rounded-full bg-primary"
                          aria-label="Unread"
                        />
                      )}
                      <CardTitle className="flex min-w-0 items-center gap-2 text-base">
                        {item.type === "DEADLINE" ? (
                          <TriangleAlert className="size-4 shrink-0 text-warning" />
                        ) : item.type === "ANNOUNCEMENT" ? (
                          <Megaphone className="size-4 shrink-0 text-primary" />
                        ) : (
                          <BellRing className="size-4 shrink-0 text-primary" />
                        )}
                        <span className="break-words">{item.title}</span>
                      </CardTitle>
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                      {item.read ? (
                        <Badge variant="outline">Read</Badge>
                      ) : (
                        <Badge variant="warning">Unread</Badge>
                      )}
                    </div>
                    <p className="shrink-0 text-xs text-muted-foreground">
                      {formatDateTime(item.createdAt)}
                    </p>
                  </div>
                  <CardDescription className="whitespace-pre-line text-sm leading-relaxed text-foreground/80">
                    {item.body}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-2 pt-0">
                  {!item.read && (
                    <MarkNotificationReadButton notificationId={item.id} />
                  )}
                  {link && (
                    <Button asChild variant="ghost" size="sm" className="h-8">
                      <Link href={link}>
                        Open
                        <ArrowUpRight className="size-3.5" />
                      </Link>
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
          <Pagination
            basePath="/notifications"
            meta={result.meta}
            filters={filters}
          />
        </div>
      )}
    </>
  );
}
