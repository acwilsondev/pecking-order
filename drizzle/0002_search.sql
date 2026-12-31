-- Suggestions while typing. pg_trgm ships with Postgres and is "trusted", so the database's
-- owner can add it.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
-- The expression is items.name_key without accents and apostrophes, exactly as
-- src/lib/server/suggest.ts searches it; the two have to stay alike for the index to be used.
CREATE INDEX "items_name_key_trgm" ON "items" USING gin (
	(regexp_replace(normalize("name_key", NFD), '[\u0300-\u036f''’]', '', 'g')) gin_trgm_ops
);
