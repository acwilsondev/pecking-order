# Find Instead of Retype, with TMDB: Implementation Plan

> Execute task by task with `superpowers:executing-plans`, test-first, at least one commit per task.

**Goal:** One add box that suggests existing items in every topic, plus TMDB films in topics whose source is TMDB.

**Architecture:** Suggestions come from two independent endpoints, so a slow TMDB never delays the app's own results. `src/lib/server/tmdb.ts` is the only code that talks to TMDB. Linked items are ordinary `items` rows with a source id; ranking, lists and compare do not change.

**Spec:** `docs/find-and-tmdb-design.html`. If plan and spec disagree, the spec wins.

## Global constraints

- Existing data survives: people already run the app with real data. No migration drops or rewrites names, fields, rankings or notes.
- No new environment variable for people to set. The TMDB key is set in Admin only.
- The key is never sent to a browser after saving, never logged, and never in an error message or URL that is logged.
- Only an admin can read or change connections or a topic's source, checked on the server in every load and action.
- Every new endpoint needs a session and works only in its own topic. Archived topics stay read-only.
- Without a key or a source, every topic works as today apart from suggestions. Adding by hand works with JavaScript off.
- The browser sends only a TMDB id. Title, year, director and poster path always come from the server's own request.
- Tests never call the real TMDB. No merging, TV, ratings, cast, imports or placeholder code for them.
- Screens are designed for 390px first, tap targets at least 44px, light and dark.

## Data

- `connections(provider text pk, api_key text not null, status text, checked_at, updated_at)`; status is `ok`, `refused` or `unreachable`.
- `topics.source text null` (only `tmdb`).
- `items`: `source text null`, `source_id text null`, `poster_path text null`, `original_title text null`, `refreshed_at timestamptz null`. Unique on `(topic_id, source, source_id)`; nulls stay allowed.
- Year and director are stored in `items.fields` under the topic field keys `year` and `director`, so filters keep working. Turning the source on adds whichever is missing (`year` number, `director` text); refuse with a clear message if that passes 8 fields. Those two cannot be removed while the source is on.
- `items.source_fields text[] null`: which of year and director TMDB supplied. Only those are locked, overwritten by a refresh or cleared.
- `items.typed_fields jsonb null`: what a person had typed in a field TMDB's value has taken over. It is put back when that value is cleared or withdrawn, or the film is unlinked.
- Extension `pg_trgm`. No trigram index: the planner did not use one for a search within a topic.

## Review focus

1. Two people pick the same film at once: one item, no error page (Task 4).
2. TMDB is down, slow, refuses the key or answers 429: own suggestions still show and adding by hand works (Tasks 3, 5).
3. Data older than the limit is cleared even with no key and after the app was off for months; name, rankings and notes stay (Task 6).
4. The key does not appear in page data, HTML, logs or errors (Task 2).
5. Picking a film when a hand-typed one with that name exists asks "Is it this one?", and yes links it rather than adding a second (Task 4).

---

### Task 1: Suggestions from the app
- [x] Migration for `pg_trgm` and the index. Test it on a database that has the two existing migrations and data in it.
- [x] `suggestItems(db, userId, topicId, query): Promise<Suggestion[]>`, at most 8, best first: prefix, then contains, then similar. Each has id, name, subtitle, posterPath, and `mine`: `{ kind: 'ranked', rank } | { kind: 'want' } | null`.
- [x] Tests: "joes piza" finds "Joe's Pizza"; accents, apostrophes, `%`, `_`, `\`, emoji and one-letter queries; nothing from other topics; unrelated words find nothing.
- [x] `GET /t/[slug]/suggest?q=`: 401 without a session (not a redirect to HTML), 404 for a wrong topic, `q` cut to 200 characters.
- [x] Add screen: suggestions from 2 characters, after a 250 ms pause, and older answers never replace newer ones. Works by keyboard and screen reader. A ranked suggestion opens the item; any other goes to rank or save for later. "Add … by hand" is always offered.

### Task 2: Admin → Connections
- [x] `getConnection` returns `{ status, lastFour, checkedAt }` and never the key. A separate server-only function returns the key to `tmdb.ts`.
- [x] Save checks the key with TMDB first. Refused: not saved, old key kept. Unreachable: not saved, says to try again. Accept both kinds TMDB issues, the short API key and the long read access token; check in its docs how each is sent.
- [x] Replace and Remove. Remove asks first and says what happens to films.
- [x] Topic form: Source is None or TMDB. TMDB is disabled without a key and links to Connections.
- [x] Tests: non-admins get 403 on load and every action; page data, HTML and captured logs never contain the key.

### Task 3: TMDB client
- [x] `createTmdb({ baseUrl, key, fetch })` with `check()`, `search(query)`, `film(id)`. Typed errors: refused, busy (429, honouring Retry-After), unavailable, not found. 5-second timeout. Check endpoints and fields against the current docs at developer.themoviedb.org.
- [x] English titles, no adult results, up to 8 results with title, original title when different, year and poster path. Film adds the directors, joined by commas.
- [x] Validate everything received with zod. A poster path must be a plain TMDB file name, or it is dropped. Missing date, director or poster is normal.
- [x] A fake TMDB in `tests/support/`, also used by browser tests through an internal base-URL override that is commented as test-only.
- [x] A refused key during use sets the connection status to `refused`.

### Task 4: Adding and linking films
- [x] `GET /t/[slug]/suggest/tmdb?q=`: only for topics with the source; leaves out films already in the topic; returns `{ results, problem }`. At most 40 searches per person per 10 seconds.
- [x] `addFromTmdb(db, userId, topicId, tmdbId, opts)`: fetch outside any transaction; then, under a lock, reuse the linked item, ask about hand-typed items with the same name key, or create. New items take TMDB's title.
- [x] `linkItem` and `unlinkItem`: linking keeps the item's name, rankings and notes and fills year, director and poster. If the film is already on another item, say which and change nothing. Unlinking puts back a typed year or director, keeps TMDB's where none was typed, and drops the poster. Same permission as editing an item.
- [x] Editing a linked item cannot change year or director, on the server too. The name stays editable.
- [x] Fix: saving for later while the item is deleted gives "No such item." (404), not "Internal Error". Reproduce it with a test first.

### Task 5: Screens
- [x] TMDB results under "From TMDB" in the add box, with posters and years; a quiet line when TMDB can't be reached.
- [x] `Poster.svelte`: fixed size so lists don't jump, a plain placeholder when missing or failed, lazy loading, `referrerpolicy="no-referrer"`, empty alt text beside a title. Loads from image.tmdb.org at a size near the shown one.
- [x] Posters in suggestions, ranked and want lists, matchups, compare and the item page. Topics without a source look as they do now.
- [x] "Find on TMDB" and Unlink on the item page.
- [x] About page, linked for every signed-in person: TMDB's approved logo, unmodified and less prominent than the app's name, and: "This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB."
- [x] Browser tests: add a film from TMDB and rank it; add by hand while TMDB is down; link an existing film.

### Task 6: Keeping within six months
- [x] `refreshFilms(db, tmdb | null, now)`: items not refreshed for 150 days are fetched again, one at a time, stopping early on refused or busy. Then anything over 175 days old is unlinked and loses poster, original title, and the year and director TMDB supplied; typed ones come back. The name, rankings and notes stay.
- [x] A film TMDB no longer has: leave it until the 175-day rule clears it.
- [x] Runs shortly after start and daily, under a try-lock so only one instance works. It never delays startup or `/healthz`, and stops cleanly at shutdown.
- [x] Tests with a set clock: day 149, 151 and 176; no key; TMDB failing; one bad film doesn't block the rest.

### Task 7: Upgrade proof and docs
- [x] A test that takes a database made by the current `main`, with people, rankings, notes and wants, migrates it, and finds them unchanged.
- [x] README: suggestions, getting a TMDB key, where the key is stored and that backups contain it, six months, that posters load from TMDB, and that a self-managed Postgres must allow `pg_trgm`.
- [x] All checks, all tests, the image and Compose jobs, and idle memory still under 250 MB. Screenshots of each changed screen, light and dark, at 390px.
