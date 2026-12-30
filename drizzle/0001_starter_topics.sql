-- Starter topics live in a migration, so they are added once and never come back.
INSERT INTO "topics" ("slug", "name", "icon", "done_label", "want_label", "fields") VALUES
	('restaurants', 'Restaurants', '🍽️', 'Been', 'Want to try',
		'[{"key":"city","label":"City","type":"text"},{"key":"cuisine","label":"Cuisine","type":"text"}]'),
	('movies', 'Movies', '🎬', 'Watched', 'Want to watch',
		'[{"key":"year","label":"Year","type":"number"}]')
ON CONFLICT ("slug") DO NOTHING;
