ALTER TABLE "items" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "source_id" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "poster_path" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "original_title" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "refreshed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "source_fields" text[];--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_topic_source" UNIQUE("topic_id","source","source_id");