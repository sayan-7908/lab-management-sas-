-- Phase 7 query-plan review:
-- The teacher lab-scope submission list orders by ("submittedAt" DESC, "id" DESC)
-- across an OR filter (submission lab OR assignment lab). Without a timeline
-- index PostgreSQL scans the entire Submission table and sorts all matching
-- rows (measured 55.28 ms / 120k rows on the synthetic review dataset). Adding
-- this composite timeline index lets the planner walk the newest rows first and
-- stop after the page limit (measured 0.62 ms on the same dataset). The index
-- also backs any future global "latest submissions" reads ordered by timeline.
CREATE INDEX "Submission_submittedAt_id_idx" ON "Submission"("submittedAt", "id");
