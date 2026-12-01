CREATE TABLE "pipeline_run_cleanups" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" varchar(100) NOT NULL,
	"project_id" varchar(100) NOT NULL,
	"key" varchar(200) NOT NULL,
	"cleanup_name" varchar(100) NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sequence" integer NOT NULL,
	"registered_by" varchar(100) NOT NULL,
	"status" varchar(20) NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"logs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "pipeline_runs" ADD COLUMN "outcome" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_pipeline_run_cleanups_key" ON "pipeline_run_cleanups" USING btree ("run_id","key");--> statement-breakpoint
CREATE INDEX "idx_pipeline_run_cleanups_run_seq" ON "pipeline_run_cleanups" USING btree ("run_id","sequence");--> statement-breakpoint
CREATE INDEX "idx_pipeline_run_cleanups_pending" ON "pipeline_run_cleanups" USING btree ("project_id","next_attempt_at") WHERE status = 'pending';--> statement-breakpoint
WITH "last_action" AS (
  SELECT DISTINCT ON ("run_id") "run_id", "from_node_id", "node_run_id", "action", "actor_type", "actor_id", "context"
  FROM "pipeline_action_records"
  ORDER BY "run_id", "sequence" DESC
)
UPDATE "pipeline_runs" AS r SET
  "outcome" = jsonb_strip_nulls(jsonb_build_object(
    'kind', CASE WHEN r."status" = 'cancelled' THEN 'cancelled' ELSE 'completed' END,
    'nodeId', a."from_node_id",
    'action', a."action",
    'actorType', a."actor_type",
    'actorId', a."actor_id",
    'summary', COALESCE(a."context"->>'summary', a."context"->>'reason', r."status_summary", r."status"),
    'reason', CASE WHEN r."status" = 'cancelled' THEN a."context"->>'reason' END,
    'at', to_char(COALESCE(r."finished_at", r."updated_at") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )),
  "current_node_id" = a."from_node_id",
  "active_node_run_id" = COALESCE(a."node_run_id", r."active_node_run_id")
FROM "last_action" AS a
WHERE a."run_id" = r."run_id" AND r."status" IN ('completed', 'cancelled');--> statement-breakpoint
DELETE FROM "pipeline_node_runs" WHERE "executor_type" = 'terminal';--> statement-breakpoint
UPDATE "pipeline_revisions" SET "nodes_snapshot" = (
  SELECT COALESCE(
    jsonb_agg((t."node" - 'terminal') || jsonb_build_object('allowFinish', t."node"->>'executor' = 'ts') ORDER BY t."ord"),
    '[]'::jsonb
  )
  FROM jsonb_array_elements("nodes_snapshot") WITH ORDINALITY AS t("node", "ord")
  WHERE t."node"->>'executor' <> 'terminal'
);
