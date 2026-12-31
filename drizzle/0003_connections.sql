CREATE TABLE "connections" (
	"provider" text PRIMARY KEY NOT NULL,
	"api_key" text NOT NULL,
	"status" text NOT NULL,
	"checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "source" text;