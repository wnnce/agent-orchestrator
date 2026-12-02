ALTER TABLE "pipeline_node_runs" ADD COLUMN "human_wait" jsonb;--> statement-breakpoint
UPDATE "pipeline_action_records" SET "action" = 'pipeline_request_input' WHERE "action" = 'pipeline_request_confirmation';--> statement-breakpoint
UPDATE "pipeline_node_runs" SET "final_action" = 'pipeline_request_input' WHERE "final_action" = 'pipeline_request_confirmation';--> statement-breakpoint
-- Nodes already waiting for a person: a human node or a manual gate waits for approval of what it
-- hands on; anything else (a question, a missed flow action, a stopped pipeline_prev) for a reply.
WITH "last_action" AS (
  SELECT DISTINCT ON ("node_run_id") "node_run_id", "record_id", "action"
  FROM "pipeline_action_records"
  WHERE "node_run_id" IS NOT NULL
  ORDER BY "node_run_id", "sequence" DESC
)
UPDATE "pipeline_node_runs" AS nr SET "human_wait" = CASE
  WHEN n."executor_type" = 'human' THEN jsonb_build_object(
    'kind', 'approval',
    'summary', COALESCE(n."output_summary", 'Waiting for human approval'),
    'proposal', jsonb_strip_nulls(jsonb_build_object('action', 'next', 'recordId', n."triggered_by_record_id"))
  )
  WHEN a."action" = 'pipeline_next' THEN jsonb_build_object(
    'kind', 'approval',
    'summary', COALESCE(n."output_summary", 'Ready for manual confirmation'),
    'proposal', jsonb_build_object('action', 'next', 'recordId', a."record_id")
  )
  ELSE jsonb_build_object(
    'kind', 'input',
    'summary', COALESCE(n."output_summary", 'Awaiting human input'),
    'question', COALESCE(n."output_summary", 'Send instructions to continue.'),
    'fields', jsonb_build_array(jsonb_build_object(
      'name', 'reply', 'label', 'Reply', 'type', 'textarea', 'required', true
    ))
  )
END
FROM "pipeline_node_runs" AS n
LEFT JOIN "last_action" AS a ON a."node_run_id" = n."node_run_id"
WHERE nr."node_run_id" = n."node_run_id" AND n."status" = 'waiting_confirmation';--> statement-breakpoint
UPDATE "pipeline_runs" SET "status" = 'waiting_human' WHERE "status" = 'waiting_confirmation';--> statement-breakpoint
UPDATE "pipeline_node_runs" SET "status" = 'waiting_human' WHERE "status" = 'waiting_confirmation';--> statement-breakpoint
UPDATE "pipeline_action_records" SET "from_status" = 'waiting_human' WHERE "from_status" = 'waiting_confirmation';--> statement-breakpoint
UPDATE "pipeline_action_records" SET "to_status" = 'waiting_human' WHERE "to_status" = 'waiting_confirmation';
