# Books from Open Library: Implementation Plan

> Execute task by task with `superpowers:executing-plans`, test-first, at least one commit per task.

**Goal:** Topics can use Open Library as their source, so the add box suggests books with author, year and cover.

**Architecture:** A source interface (`search`, `get`, the fields it fills, its image address) with two implementations, TMDB and Open Library. `src/lib/server/openlibrary.ts` is the only code that talks to Open Library. Linked items stay ordinary `items` rows; ranking, lists and compare do not change.

**Spec:** `docs/books-design.html`. If plan and spec disagree, the spec wins.

## Global constraints

- Existing data survives. Migrations only add or relax columns. Linked films keep working unchanged.
- No new environment variable. Nothing is required to use Open Library.
- The browser sends only a source id. Title, author, year and cover id come from the server's own request.
- The server checks the id shape (`^OL\d+W$`) before putting it in an address.
- Every endpoint needs a session and works only in its own topic. Only an admin changes a source or the contact email.
- Tests never call the real Open Library.
- Without Open Library turned on, no request goes to it.

## Data

- `topics.source` and `items.source`: add `openlibrary` (TypeScript enum; the columns are plain text).
- `items.source_id`: the work id, such as `OL45883W`. `items.poster_path`: the cover id as text.
- Fields: `author` (text, "Author") and `year` (number, "First published"). Same locking, `source_fields` and `typed_fields` rules as films.
- `connections`: add `contact text null`; make `api_key` nullable. An `openlibrary` row holds only the contact.

## Review focus

1. An item's `source` decides everything about it: which ids count as taken, which image address is used, whether a link is "the same one". Today `linkedIds`, `assertUnlinked` and `Poster.svelte` assume TMDB.
2. Many people typing at once never exceeds the request rate, and nobody waits in a long queue.
3. TMDB behaves exactly as before. The existing tests pass with changes to names only.
4. Rolling back to the previous image: book covers show as placeholders, and editing a book topic is refused until its source is None. Note this in the release.

---

### Task 1: Check Open Library's answers
- [x] Record real answers as fixtures in `tests/support/fixtures/openlibrary/`.
- [x] Check English titles and lookup by key. Findings, which Task 3 follows:
  - A lookup by `q=key:/works/<id>` with `lang=en` returns one work and its English edition. An unknown id returns no docs, not an error.
  - A search returns the edition that matched the words, in any language. Use an edition's title only when its `language` has `eng`; otherwise the work's title.
  - Edition titles can end in a series note, such as "(Dune Chronicles, Book 3)". Drop a trailing parenthesis from them.
  - Some results have keys ending in `M`. They are editions with no work: leave them out.
  - Author, cover and year can each be missing.

### Task 2: Source interface
- [x] Define the interface and move TMDB behind it: `films.ts` becomes `sourced.ts`; `filmValues` takes the source's field list; `SOURCE_FIELDS` is per source.
- [x] Filter `linkedIds` by source; compare source and id in `assertUnlinked`.
- [x] Refresh and clearing stay TMDB only, with a test that an old linked book is untouched.
- [x] All existing tests pass.
- The interface has `get`, `fields` and the noun so far. `search` joins it in Task 4 and image addresses in Task 5, with the code that uses them.

### Task 3: Open Library client
- [x] `createOpenLibrary({ baseUrl, contact, fetch })` with `search` and `get`. Errors: busy, unavailable, not found. 5-second timeout. zod on everything received. At most 8 results.
- [x] `User-Agent: PeckingOrder (<contact>)` when a contact is set.
- [x] One app-wide spacer: 1 request a second, 3 with a contact. A search still waiting when a newer one from the same person arrives is dropped. Waiting over 3 seconds answers "busy". 429 honours Retry-After.
- [x] 10-minute, size-capped cache of search answers.
- [x] Fake Open Library in `tests/support/`.

### Task 4: Adding and linking
- [x] Migration for `connections`, tested on a database from current `main`.
- [x] `GET /t/[slug]/suggest/source?q=` replaces `suggest/tmdb`.
- [x] Add, link, unlink and "Is it this one?" work for both sources. A topic with items linked to another source can still link new ones.

### Task 5: Screens
- [x] Topic form: Source is None, TMDB or Open Library. Connections: Open Library card with topic buttons (with Undo) and the contact email.
- [x] Add box: "From Open Library", 3 characters, 600 ms pause. TMDB keeps 2 and 250 ms.
- [x] `Poster.svelte` takes the item's source. Covers: `https://covers.openlibrary.org/b/id/<id>-M.jpg?default=false`, `S` for small boxes.
- [x] "Find on Open Library" and Unlink on the item page. About page credits Open Library.
- [x] Browser tests: add a book and rank it; add by hand while Open Library is down; link an existing book.

### Task 6: Docs and proof
- [x] README: turning books on, the contact email, what is sent to Open Library, that covers load from it.
- [x] All checks and tests. Screenshots of changed screens, light and dark, at 390px.

## Where the build differs

- `search` and `ready` are on the source interface; image addresses and wording are in `src/lib/sources.ts`, which the browser can use.
- `useTmdb` and `undoTmdb` remain as short forms of `useSource` and `undoSource`.
