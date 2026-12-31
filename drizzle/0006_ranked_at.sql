ALTER TABLE "rankings" ADD COLUMN "ranked_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- Rankings from before the column: the newest matchup in which the person placed the item. The
-- first item of a group has none, so it keeps the date of its first ranking. That date also wins
-- over a matchup left from before the item was removed and added again.
UPDATE "rankings" r SET "ranked_at" = greatest(
	r."created_at",
	(SELECT max(m."created_at") FROM "matchups" m
		WHERE m."user_id" = r."user_id" AND m."item_id" = r."item_id")
);
