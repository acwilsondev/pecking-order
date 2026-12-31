-- A film's year is the year it came out, and its label now says so. Only the label TMDB's field was
-- given is renamed: where the key is "year", the label is still exactly "Year", and the topic is the
-- films one or takes TMDB. A topic that already has a field called "Release year" is left alone, as
-- two fields of one name could not be saved. Keys and stored values don't change.
UPDATE "topics" SET "fields" = (
	SELECT jsonb_agg(
		CASE WHEN field ->> 'key' = 'year' AND field ->> 'label' = 'Year'
			THEN jsonb_set(field, '{label}', '"Release year"')
			ELSE field
		END
		ORDER BY place
	)
	FROM jsonb_array_elements("topics"."fields") WITH ORDINALITY AS listed(field, place)
)
WHERE ("slug" = 'movies' OR "source" = 'tmdb')
	AND "fields" @> '[{"key": "year", "label": "Year"}]'
	AND NOT EXISTS (
		SELECT 1 FROM jsonb_array_elements("topics"."fields") AS other(field)
		WHERE lower(field ->> 'label') = 'release year'
	);
