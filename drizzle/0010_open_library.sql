ALTER TABLE "connections" ALTER COLUMN "api_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connections" ADD COLUMN "contact" text;