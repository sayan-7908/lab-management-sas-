"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { FlaskConical, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Select } from "@/components/ui/select";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";
import { cn } from "@/lib/utils";

export interface TeacherLabSwitcherLab {
  id: string;
  code: string;
  name: string;
  status: string;
}

interface TeacherLabSwitcherProps {
  labs: TeacherLabSwitcherLab[];
  currentLabId: string | null;
  variant?: "sidebar" | "inline";
  onSwitched?: () => void;
  className?: string;
}

function pathAfterLabSwitch(pathname: string): string | null {
  const match = pathname.match(
    /^\/teacher\/(assignments|problems|submissions|grades|students|lab|analytics|leaderboard)(?:\/(.+))?$/,
  );
  if (!match) return null;
  const section = match[1];
  const rest = match[2];
  if (!rest) return null;
  return `/teacher/${section}`;
}

export function TeacherLabSwitcher({
  labs,
  currentLabId,
  variant = "sidebar",
  onSwitched,
  className,
}: TeacherLabSwitcherProps) {
  const router = useRouter();
  const pathname = usePathname();
  const selectId = React.useId();
  const [switching, setSwitching] = React.useState(false);
  const [pendingLabId, setPendingLabId] = React.useState<string | null>(null);

  const resolvedCurrentLabId = React.useMemo(() => {
    if (currentLabId && labs.some((lab) => lab.id === currentLabId)) {
      return currentLabId;
    }
    return labs[0]?.id ?? "";
  }, [currentLabId, labs]);

  // Once the refreshed server props reflect the pending lab, the switch is
  // complete; derive the idle state instead of synchronizing via an effect.
  const activePendingLabId =
    pendingLabId && pendingLabId !== resolvedCurrentLabId
      ? pendingLabId
      : null;
  const isSwitching = switching && activePendingLabId !== null;

  if (labs.length === 0) {
    if (variant === "inline") return null;
    return (
      <div
        className={cn(
          "rounded-xl border border-dashed border-sidebar-border/80 bg-card/40 px-3 py-2.5",
          className,
        )}
      >
        <p className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
          Active lab
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          No active lab assigned
        </p>
      </div>
    );
  }

  const selectedLab =
    labs.find((lab) => lab.id === resolvedCurrentLabId) ?? labs[0];
  const selectValue = activePendingLabId ?? resolvedCurrentLabId;

  const handleChange = async (nextLabId: string) => {
    if (!nextLabId || nextLabId === resolvedCurrentLabId || isSwitching) return;
    setSwitching(true);
    setPendingLabId(nextLabId);
    try {
      await adminApiRequest<unknown>("/api/v1/teacher/lab-context", {
        method: "POST",
        body: { labId: nextLabId },
      });
      const nextPath = pathAfterLabSwitch(pathname);
      if (nextPath) {
        router.push(nextPath);
      }
      router.refresh();
      onSwitched?.();
      toast.success("Active lab switched.");
    } catch (error) {
      setSwitching(false);
      setPendingLabId(null);
      toast.error(errorMessage(error));
    }
  };

  if (variant === "inline") {
    if (labs.length === 1 && selectedLab) {
      return (
        <span
          className={cn(
            "inline-flex max-w-full items-center gap-1.5 truncate text-[11px] text-muted-foreground",
            className,
          )}
          title={`Active lab: ${selectedLab.name} (${selectedLab.code})`}
        >
          <FlaskConical className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">
            <span className="font-mono">{selectedLab.code}</span>
            <span className="hidden sm:inline"> · {selectedLab.name}</span>
          </span>
        </span>
      );
    }
    return (
      <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
        <FlaskConical
          className="size-3 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <Select
          aria-label="Active lab"
          value={selectValue}
          disabled={isSwitching}
          onChange={(event) => void handleChange(event.target.value)}
          className="h-6 max-w-52 rounded-md border-border/70 bg-card/70 px-1.5 py-0 pr-1 text-[11px] font-medium shadow-none sm:max-w-72"
        >
          {labs.map((lab) => (
            <option key={lab.id} value={lab.id}>
              {lab.code} — {lab.name}
            </option>
          ))}
        </Select>
        {isSwitching && (
          <Loader2
            className="size-3 animate-spin text-muted-foreground"
            aria-hidden="true"
          />
        )}
      </div>
    );
  }

  if (labs.length === 1 && selectedLab) {
    return (
      <div
        className={cn(
          "rounded-xl border border-sidebar-border/70 bg-card/60 p-3 shadow-xs",
          className,
        )}
      >
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <FlaskConical className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
              Active lab
            </p>
            <p className="truncate text-xs font-semibold text-sidebar-foreground">
              {selectedLab.name}
            </p>
            <p className="truncate font-mono text-[10px] text-muted-foreground">
              {selectedLab.code}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "rounded-xl border border-sidebar-border/70 bg-card/60 p-3 shadow-xs",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <FlaskConical className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <label
            htmlFor={selectId}
            className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase"
          >
            Active lab
          </label>
          <div className="mt-1 flex items-center gap-1.5">
            <Select
              id={selectId}
              value={selectValue}
              disabled={isSwitching}
              onChange={(event) => void handleChange(event.target.value)}
              className="h-8 rounded-lg bg-card/80 px-2 py-0 text-xs font-medium"
            >
              {labs.map((lab) => (
                <option key={lab.id} value={lab.id}>
                  {lab.code} — {lab.name}
                </option>
              ))}
            </Select>
            {isSwitching && (
              <Loader2
                className="size-3.5 shrink-0 animate-spin text-muted-foreground"
                aria-hidden="true"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
