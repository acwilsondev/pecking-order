-- Suggestions while typing. pg_trgm ships with Postgres and is "trusted", so the database's
-- owner can add it. There is no trigram index: with the search narrowed to a topic, the planner
-- never chose one over the topic's own, even with several topics of 10,000 items.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
