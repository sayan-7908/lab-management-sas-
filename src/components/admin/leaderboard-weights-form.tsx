"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { FormActions, FormField } from "@/components/admin/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminApiRequest, errorMessage } from "@/lib/admin-client";
import type { LeaderboardWeights } from "@/lib/leaderboard";

interface WeightField {
  key: keyof LeaderboardWeights;
  label: string;
  hint: string;
  max: number;
}

const WEIGHT_FIELDS: WeightField[] = [
  {
    key: "easyPoints",
    label: "Easy problem points",
    hint: "Points for each unique solved easy problem in the period.",
    max: 1000,
  },
  {
    key: "mediumPoints",
    label: "Medium problem points",
    hint: "Points for each unique solved medium problem in the period.",
    max: 1000,
  },
  {
    key: "hardPoints",
    label: "Hard problem points",
    hint: "Points for each unique solved hard problem in the period.",
    max: 1000,
  },
  {
    key: "assignmentMaxPoints",
    label: "Max assignment points",
    hint: "Each graded assignment contributes (finalScore / totalMarks) × this value.",
    max: 1000,
  },
  {
    key: "assignmentPointsCap",
    label: "Assignment points cap per period",
    hint: "Upper bound on assignment points counted in a leaderboard period.",
    max: 100000,
  },
  {
    key: "streakPointsPerDay",
    label: "Streak points per day",
    hint: "Points added for each day of the current coding streak.",
    max: 1000,
  },
  {
    key: "streakCapDays",
    label: "Streak cap (days)",
    hint: "Maximum current-streak days credited.",
    max: 3660,
  },
  {
    key: "activeDayPoints",
    label: "Active-day points per day",
    hint: "Points added for each active day in the leaderboard period.",
    max: 1000,
  },
  {
    key: "activeDaysCap",
    label: "Active-days cap (days)",
    hint: "Maximum active days credited in the period.",
    max: 3660,
  },
];

export function LeaderboardWeightsForm({
  formKey,
  weights,
  timeZone,
  updatedAt,
}: {
  formKey: string;
  weights: LeaderboardWeights;
  timeZone: string;
  updatedAt: string | null;
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = React.useState(false);
  const [rebuilding, setRebuilding] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSubmitting(true);
    setFormError(null);
    try {
      const body = Object.fromEntries(
        WEIGHT_FIELDS.map((field) => [
          field.key,
          Number(data.get(field.key) ?? 0),
        ]),
      );
      await adminApiRequest("/api/v1/admin/leaderboards/weights", {
        method: "PUT",
        body,
      });
      toast.success("Leaderboard weights saved and snapshots rebuilt.");
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const rebuildAll = async () => {
    setRebuilding(true);
    setFormError(null);
    try {
      await adminApiRequest("/api/v1/admin/leaderboards/rebuild", {
        method: "POST",
        body: {},
      });
      toast.success("All leaderboard snapshots rebuilt from live data.");
      router.refresh();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setRebuilding(false);
    }
  };

  return (
    <div id="leaderboard-weights" className="space-y-4">
      <form
        key={formKey}
        onSubmit={(event) => void onSubmit(event)}
        className="space-y-5"
      >
        {formError && (
          <Alert variant="destructive">
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {WEIGHT_FIELDS.map((field) => (
            <FormField
              key={field.key}
              label={field.label}
              htmlFor={`leaderboard-weight-${field.key}`}
              required
              hint={field.hint}
            >
              <Input
                id={`leaderboard-weight-${field.key}`}
                name={field.key}
                type="number"
                inputMode="numeric"
                min={0}
                max={field.max}
                step={1}
                required
                defaultValue={weights[field.key]}
              />
            </FormField>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <p>
            Weights apply to periods using the college timezone ({timeZone}).
            Saving rebuilds all snapshots immediately and writes an audit entry.
          </p>
          <p>
            {updatedAt
              ? `Last updated ${new Date(updatedAt).toISOString()}`
              : "Using default weights"}
          </p>
        </div>
        <FormActions
          submitting={submitting}
          submitLabel="Save weights and rebuild"
        />
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/20 p-4">
        <div className="text-sm">
          <p className="font-medium text-foreground">
            Recompute snapshots from live data
          </p>
          <p className="text-xs text-muted-foreground">
            Rebuilds every college, department, and lab snapshot across all
            periods without changing weights.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9"
          disabled={rebuilding}
          onClick={() => void rebuildAll()}
        >
          {rebuilding ? (
            <RefreshCw className="size-3.5 animate-spin" />
          ) : (
            <RotateCcw className="size-3.5" />
          )}
          {rebuilding ? "Rebuilding..." : "Rebuild all snapshots"}
        </Button>
      </div>
    </div>
  );
}
