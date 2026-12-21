"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";

export function SubmissionAutoRefresh({ status }: { status: string }) {
  const router = useRouter();
  const active = status === "PENDING" || status === "RUNNING";

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => router.refresh(), 2_000);
    return () => window.clearInterval(timer);
  }, [active, router]);

  if (!active) return null;

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
      <LoaderCircle className="size-4 animate-spin" />
      {status === "PENDING"
        ? "This submission is queued for judging. The page refreshes automatically."
        : "This submission is being judged. The page refreshes automatically."}
    </div>
  );
}
