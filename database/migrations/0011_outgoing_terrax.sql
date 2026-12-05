CREATE TABLE "agent_memories" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" varchar(100) NOT NULL,
	"hash" char(7) NOT NULL,
	"title" varchar(100) NOT NULL,
	"body" text NOT NULL,
	"keyword_ids" bigint[] NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_memory_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" varchar(100) NOT NULL,
	"kind" varchar(20) NOT NULL,
	"memory_id" bigint,
	"origin_kind" varchar(20) NOT NULL,
	"origin_id" varchar(100) NOT NULL,
	"turn_id" varchar(100),
	"rank" smallint,
	"score" real,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_memory_keywords" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" varchar(100) NOT NULL,
	"name" varchar(32) NOT NULL,
	"parent_id" bigint,
	"description" varchar(200),
	"aliases" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_memory_revisions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" varchar(100) NOT NULL,
	"memory_id" bigint NOT NULL,
	"hash" char(7) NOT NULL,
	"version" integer NOT NULL,
	"op" varchar(20) NOT NULL,
	"snapshot" jsonb NOT NULL,
	"reason" varchar(200),
	"origin_kind" varchar(20),
	"origin_id" varchar(100),
	"turn_id" varchar(100),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "idx_agent_memories_hash" ON "agent_memories" USING btree ("project_id","hash");--> statement-breakpoint
CREATE INDEX "idx_agent_memory_events_time" ON "agent_memory_events" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_agent_memory_keywords_name" ON "agent_memory_keywords" USING btree ("project_id","name","deleted_at");--> statement-breakpoint
CREATE INDEX "idx_agent_memory_revisions_hash" ON "agent_memory_revisions" USING btree ("project_id","hash","id" DESC NULLS LAST);