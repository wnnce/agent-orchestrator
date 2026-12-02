ALTER TABLE "pipeline_node_runs" ADD COLUMN "human_wait" jsonb;--> statement-breakpoint
UPDATE "pipeline_action_records" SET "action" = 'pipeline_request_input' WHERE "action" = 'pipeline_request_confirmation';--> statement-breakpoint
UPDATE "pipeline_node_runs" SET "final_action" = 'pipeline_request_input' WHERE "final_action" = 'pipeline_request_confirmation';--> statement-breakpoint
WITH "last_wait_action" AS (
  SELECT DISTINCT ON ("node_run_id") "node_run_id", "action", "context"
  FROM "pipeline_action_records"
  WHERE "node_run_id" IS NOT NULL
  ORDER BY "node_run_id", "sequence" DESC
)
UPDATE "pipeline_node_runs" AS nr SET
  "human_wait" = CASE
    WHEN a."action" = 'system_loop_breaker' THEN jsonb_build_object(
      'kind', 'loop_breaker',
      'summary', COALESCE(a."context"->>'summary', nr."output_summary", 'Loop breaker tripped'),
      'edge', nr."node_id" || '->' || COALESCE(a."context"->>'targetNodeId', nr."node_id"),
      'loopCount', 0,
      'maxLoops', 0,
      'targetNodeId', COALESCE(a."context"->>'targetNodeId', nr."node_id"),
      'originalFeedback', a."context"->>'feedback'
    )
    WHEN a."action" IN ('pipeline_request_input', 'system_fallback') THEN jsonb_build_object(
      'kind', 'needs_input',
      'summary', COALESCE(a."context"->>'summary', nr."output_summary", 'Awaiting human input'),
      'question', COALESCE(a."context"->>'question', a."context"->>'summary', 'Please provide guidance to continue.'),
      'fields', jsonb_build_array(jsonb_build_object(
        'name', 'reply',
        'label', 'Reply',
        'type', 'textarea',
        'required', true
      ))
    )
    ELSE jsonb_build_object(
      'kind', 'gate_approval',
      'summary', COALESCE(a."context"->>'summary', nr."output_summary", 'Waiting for approval')
    )
  END
FROM "last_wait_action" AS a
WHERE nr."status" = 'waiting_confirmation' AND nr."human_wait" IS NULL AND a."node_run_id" = nr."node_run_id";--> statement-breakpoint
UPDATE "pipeline_node_runs"
SET "human_wait" = jsonb_build_object(
  'kind', CASE WHEN "executor_type" = 'human' THEN 'gate_approval' ELSE 'needs_input' END,
  'summary', COALESCE("output_summary", 'Waiting for human action')
) || CASE
  WHEN "executor_type" = 'human' THEN '{}'::jsonb
  ELSE jsonb_build_object(
    'question', COALESCE("output_summary", 'Please provide guidance to continue.'),
    'fields', jsonb_build_array(jsonb_build_object(
      'name', 'reply',
      'label', 'Reply',
      'type', 'textarea',
      'required', true
    ))
  )
END
WHERE "status" = 'waiting_confirmation' AND "human_wait" IS NULL;
