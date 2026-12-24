"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCheck, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";

export function MarkNotificationReadButton({
  notificationId,
}: {
  notificationId: string;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);

  const markRead = async () => {
    setPending(true);
    try {
      await adminApiRequest(`/api/v1/notifications/${notificationId}/read`, {
        method: "POST",
      });
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8"
      disabled={pending}
      onClick={() => void markRead()}
    >
      {pending && <LoaderCircle className="size-3.5 animate-spin" />}
      Mark read
    </Button>
  );
}

export function MarkAllNotificationsReadButton({
  unreadCount,
}: {
  unreadCount: number;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);

  const markAll = async () => {
    setPending(true);
    try {
      await adminApiRequest("/api/v1/notifications/read-all", {
        method: "POST",
      });
      toast.success("All notifications marked read.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setPending(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-9"
      disabled={pending || unreadCount === 0}
      onClick={() => void markAll()}
    >
      {pending ? (
        <LoaderCircle className="size-3.5 animate-spin" />
      ) : (
        <CheckCheck className="size-3.5" />
      )}
      Mark all read
    </Button>
  );
}
