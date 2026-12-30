# Pecking Order MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A self-hosted web app where people rank things within admin-defined topics by answering pairwise matchups.

**Architecture:** One SvelteKit app (server and UI) backed by Postgres. The matchup engine is pure TypeScript shared by browser and server: the browser runs the matchups, then submits all answers once, and the server replays them against the current list before saving. Routes stay thin and call service functions in `src/lib/server/`.

**Tech Stack:** Node 24 in the image (local machine has 26), SvelteKit 3, Svelte 5, TypeScript 7, adapter-node 6, Drizzle ORM 0.45 with `postgres` 4, zod 4, openid-client 6, @node-rs/argon2 2, Vitest 5, Playwright 1.66, embedded-postgres 18.x (tests and local dev). If two of these refuse to install together, use the newest compatible version and note it in the README.

**Spec:** `docs/design.html`

## Global Constraints

- Postgres 18. Tests run on a real Postgres through `embedded-postgres`, pinned to an 18.x version (`latest` is a 19 beta). Docker is not available on the development machine.
- Image platforms: `linux/arm64` and `linux/amd64`. Runs as a non-root user.
- App plus Postgres under 250 MB when idle.
- No open sign-up. No feed, followers, streaks, recommendations, photos, maps, imports or cross-topic rankings.
- Phase 2 (suggestions) and phase 3 (merging) are not built, and get no placeholder code or columns.
- Buckets are exactly `liked`, `fine`, `disliked`. Score ranges: 10–6.7, 6.6–3.4, 3.3–0, evenly spaced, one decimal.
- Scores are hidden until the user has 5 ranked items in that topic. The order still shows.
- Every route except `/login`, `/setup`, `/auth/*`, `/healthz` and static assets requires a session. Every `/admin` load and action checks for the admin role on the server.
- Never log passwords, session tokens or client secrets.
- UI is designed for 390px width first. Tap targets are at least 44px. Works in light and dark.
- The repository is public and MIT licensed. Nothing in code, docs, tests or commits names a real person, household, server or domain; use `example.com`. Dependencies must have licenses compatible with MIT.

## Review Focus

1. The same list is changed on a second device mid-matchup: the save is refused with "Your list changed. Start this one again." and nothing is written (Task 4).
2. Double-tapping Save, or two saves at once: one ranking, and positions stay 0..n-1 with no gaps or repeats (Task 4).
3. Names with emoji, accents, apostrophes or extra spaces, or only spaces: stored as typed after trimming, matched without regard to case or spacing, and blank is refused (Task 3).
4. A person removed from the `admins` group signs in again: they lose the admin role (Task 6).
5. An admin changes or removes an extra field that items already use: old values stay stored, removed fields are not shown, and nothing crashes (Task 3).

## File Map

| Path | Responsibility |
|---|---|
| `src/lib/ranking/engine.ts`, `score.ts` | Pure matchup and score logic, no imports from server code |
| `src/lib/server/db/schema.ts`, `index.ts`, `migrate.ts` | Tables, connection, migrations at startup |
| `src/lib/server/topics.ts`, `items.ts`, `rankings.ts`, `wants.ts`, `compare.ts` | One service per concept |
| `src/lib/server/auth/{password,session,oidc,users,rate-limit}.ts` | Sign-in |
| `src/lib/server/config.ts` | Reads and validates environment variables with zod |
| `src/hooks.server.ts` | Runs migrations, loads the session, guards routes |
| `src/routes/**` | Pages and form actions |
| `tests/db/*.test.ts`, `tests/support/pg.ts` | Tests against Postgres |
| `e2e/*.spec.ts` | Browser tests at 390x844 |
| `Dockerfile`, `compose.yaml`, `.github/workflows/ci.yml` | Packaging |

---

### Task 1: Running app with a database and tests

**Interfaces — Produces:**
- Tables (uuid keys, `created_at` on all):
  - `users(id, username unique, display_name, password_hash null, oidc_subject unique null, is_admin, disabled)`
  - `sessions(token_hash pk, user_id, expires_at)`
  - `topics(id, slug unique, name, icon, done_label, want_label, fields jsonb, archived)`
  - `items(id, topic_id, name, name_key, fields jsonb, created_by)`, index on `(topic_id, name_key)`, not unique
  - `rankings(id, user_id, topic_id, item_id, bucket, position, note, done_on date null, updated_at)`, unique `(user_id, item_id)`
  - `wants(user_id, item_id)`, primary key on both
  - `matchups(id, user_id, item_id, opponent_id, result)`; result is `new`, `existing` or `tie`
  - Deleting an item cascades to its rankings, wants and matchups.
- `type Db`; `createDb(url: string): { db: Db; close(): Promise<void> }`; `runMigrations(url: string): Promise<void>`
- `testDb(): Promise<{ db: Db; url: string; close(): Promise<void> }>` in `tests/support/pg.ts`: a fresh, migrated database per test file on one server started by Vitest's global setup on a free port.
- Scripts: `dev`, `build`, `check`, `lint`, `test:unit`, `test:db`, `test:e2e`, `db:dev`. The three test scripts must be safe to run at the same time.

- [x] Scaffold SvelteKit with strict TypeScript, ESLint and Prettier. Commit.
- [x] Write failing tests: migrations run twice without error; the starter topics `restaurants` (fields city, cuisine; labels "Been", "Want to try") and `movies` (field year; labels "Watched", "Want to watch") exist once after two runs; an archived starter topic stays archived after another run.
- [x] Implement the schema and generated migrations. Insert starter topics in a migration, so they are never re-added. `runMigrations` takes a Postgres advisory lock.
- [x] Add `GET /healthz`: 200 `ok` when `select 1` succeeds, otherwise 503. Test both.
- [x] Run `npm run check`, `lint`, `test:db`, `build`; all pass. Commit.

### Task 2: Matchup engine and scores

**Interfaces — Produces** (`src/lib/ranking/`):
```ts
type Bucket = 'liked' | 'fine' | 'disliked';
type Result = 'new' | 'existing' | 'tie';          // who was preferred
type Placement = { lo: number; hi: number };        // done when lo === hi; lo is the insert index
start(count: number): Placement
opponentIndex(p: Placement): number | null          // floor((lo+hi)/2), null when done
answer(p: Placement, r: Result): Placement          // new: hi=mid; existing: lo=mid+1; tie: lo=hi=mid+1
score(bucket: Bucket, index: number, count: number): number
SCORES_VISIBLE_FROM = 5
```

- [x] Write failing tests:
```ts
expect(opponentIndex(start(0))).toBeNull();
// for every n in 0..100 and every target index: answering truthfully lands on the target
// the largest number of answers for n=100 is 7
expect(answer(start(3), 'tie')).toEqual({ lo: 2, hi: 2 });
expect(() => answer(start(0), 'new')).toThrow();
expect(score('liked', 0, 1)).toBe(10);
expect([0,1,2,3,4].map(i => score('liked', i, 5))).toEqual([10, 9.2, 8.4, 7.5, 6.7]);
expect([score('fine',0,2), score('fine',1,2)]).toEqual([6.6, 3.4]);
expect([score('disliked',0,2), score('disliked',1,2)]).toEqual([3.3, 0]);
```
- [x] Implement. Compute scores in tenths (integers) with ties rounded half up, so floating point cannot change a result. Tests pass. Commit.

### Task 3: Topics and items

**Interfaces — Produces:**
```ts
type FieldDef = { key: string; label: string; type: 'text' | 'number' };
nameKey(name: string): string   // NFKC, trim, collapse whitespace, lowercase
listTopics(db, opts?: { includeArchived?: boolean }): Promise<Topic[]>
saveTopic(db, input: TopicInput, id?: string): Promise<Topic>
setTopicArchived(db, id: string, archived: boolean): Promise<void>
findExact(db, topicId: string, name: string): Promise<Item[]>
createItem(db, userId: string, input: { topicId; name; fields; confirmedNew: boolean }):
  Promise<{ kind: 'created'; item: Item } | { kind: 'exists'; matches: Item[] }>
updateItem(db, id: string, input: { name; fields }): Promise<Item>
deleteItem(db, actor: User, id: string): Promise<void>   // throws Forbidden
```

- [x] Write failing tests: `"  joe's   PIZZA "` matches `Joe's Pizza`; the same name in another topic does not match; `confirmedNew: true` creates a second item; `"   "` is refused; a name of emoji or accented letters is kept; names over 200 characters are refused; a non-number in a number field is refused; adding to an archived topic is refused.
- [x] Write failing tests for fields: after a field is removed from a topic, its old values remain in `items.fields`, `updateItem` preserves them, and reads still work; a field's key does not change when its label does; a stored value that no longer fits a changed type does not break reads.
- [x] Write failing tests for deletion: the creator can delete an item nobody else has ranked or saved; if someone else has, only an admin can; a non-creator cannot.
- [x] Implement. Tests pass. Commit.

### Task 4: Rankings, want list and compare

**Interfaces — Consumes:** Task 2 engine, Task 3 items. **Produces:**
```ts
type Answer = { opponentId: string; result: Result };
bucketOrder(db, userId, topicId, bucket, excludeItemId?): Promise<Item[]>
saveRanking(db, userId, input: { itemId; bucket; answers: Answer[]; note; doneOn }):
  Promise<{ kind: 'saved' } | { kind: 'stale' }>
updateRankingDetails(db, userId, itemId, { note; doneOn }): Promise<void>
removeRanking(db, userId, itemId): Promise<void>
rankedList(db, userId, topicId): Promise<{ item; bucket; rank; score: number | null; note; doneOn }[]>
addWant / removeWant(db, userId, itemId): Promise<void>
wantList(db, userId, topicId): Promise<Item[]>
compare(db, userA, userB, topicId): Promise<{ item; a: RankedEntry; b: RankedEntry }[]>
```

`saveRanking` runs in one transaction: take an advisory lock for the user and topic, load the bucket's order without the item, and replay the answers through the engine. Each `opponentId` must equal the item at `opponentIndex`, and the replay must finish exactly when the answers do; otherwise return `stale` and write nothing. Then remove any old ranking, insert the new one, renumber both affected buckets 0..n-1, append the matchups and remove the want.

- [x] Write failing tests: first item needs no answers; items land in the expected order; a tie lands just below its opponent; re-ranking moves an item between buckets with both renumbered; removing closes the gap; ranking removes the want; matchup answers are stored.
- [x] Write failing tests: an opponent that has moved, too few answers, and too many answers each return `stale` and leave rankings, wants and matchups unchanged.
- [x] Write failing concurrency tests on separate connections: 10 simultaneous saves of different first items leave positions 0..n-1; the same save sent twice at once leaves one ranking.
- [x] Write failing tests: scores are null with 4 ranked items and set with 5 across all buckets; `rank` runs liked, then fine, then disliked; `compare` returns only shared items, in A's order.
- [x] Implement. Tests pass. Commit.

### Task 5: Password sign-in and accounts

**Interfaces — Produces:** `hashPassword`, `verifyPassword`, `createSession(db, userId): Promise<{ token; expiresAt }>`, `validateSession(db, token): Promise<User | null>`, `endSession`, `event.locals.user`. Config `PASSWORD_LOGIN` defaults to `true`, or to `false` when OIDC is configured. Sessions last 30 days, renewed when under 15 remain. The cookie is HttpOnly, SameSite=Lax, and Secure when `ORIGIN` is https. Only a SHA-256 of the token is stored.

- [x] Write failing tests: `/setup` creates an admin only while there are no users, and two simultaneous setups create one; `/setup` is 404 when password login is off; a wrong password and an unknown user get the same message; within 15 minutes, the 6th failure for one username from one client address is refused, as is any try from an address after 30 failures across all names (IPv6 counted by /64); a disabled user's existing session stops working; passwords under 10 characters are refused.
- [x] Write a failing test that walks every route file and asserts that an anonymous request is redirected or refused unless the route is on the public list, and that a non-admin gets 403 for every `/admin` load and action.
- [x] Implement sign-in, sign-out, `/setup`, change own password, and `/admin/users` (create, disable, reset password, toggle admin). The last enabled admin cannot be disabled or demoted. Tests pass. Commit.

### Task 6: Single sign-on

**Interfaces — Produces:** `/auth/login`, `/auth/callback`. Config: `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_NAME` (default "SSO"), `OIDC_ADMIN_GROUP` (default `admins`). Scopes: `openid profile email groups`.

- [x] Write failing tests against a small in-process OIDC server in `tests/support/oidc.ts`: first sign-in creates a user; the second reuses it by subject; groups are read from the userinfo endpoint; membership of `admins` sets the admin role; signing in after removal from the group clears it; a wrong state or nonce is refused; a username already used by a password account gets a numeric suffix and never links to that account; a disabled user is refused.
- [x] Implement with openid-client using PKCE, state and nonce. Fetch the provider's metadata on first use, so the app starts while Authelia is down. Tests pass. Commit.

### Task 7: Add-and-rank flow

**Interfaces — Consumes:** Tasks 2–5. **Produces:** `/`, `/t/[slug]`, `/t/[slug]/add`, `/t/[slug]/rank/[itemId]`.

Flow: name and extra fields → "Is it this one?" when names match, with "No, add a new one" → "How was it?" with **Liked it / It was fine / Didn't like it** → "Which did you prefer?" with two large buttons, **Too close to call** and **Undo** → result showing rank and score, with note and date → list. "Want to try" is offered beside ranking at the first step.

- [x] Write failing Playwright tests at 390x844: rank five restaurants and check the order and scores; reuse an existing item through the prompt; undo steps back one matchup, and from the first returns to the bucket choice; leaving mid-matchup leaves the list unchanged; a list changed in a second browser context shows "Your list changed. Start this one again."; the whole flow works by keyboard.
- [x] Implement with the ranking saved when the last matchup is answered; note and date save separately from the result screen. Tests pass.
- [x] Take screenshots of each step in light and dark, look at them, and fix what is off. Commit.

### Task 8: Lists, compare and admin screens

**Interfaces — Consumes:** Tasks 3–5. **Produces:** `/t/[slug]` tabs (done, want, compare), `/t/[slug]/item/[id]`, `/admin/topics`, `/account`.

- [x] Write failing Playwright tests: filter a list by an extra field; rank an item straight from the want list and see it leave; re-rank, remove, and edit a note; open another person's list and the shared items side by side; an admin adds a topic with a custom field and its own labels, then archives it; an archived topic leaves the home page but its lists open by link, read-only; a non-admin sees no admin links; a name containing `<script>` shows as text.
- [x] Implement, including empty states that say what to do next. Tests pass.
- [x] Take and check screenshots as in Task 7. Commit.

### Task 9: Install, package and document

- [x] Add a web manifest, icons, and a service worker that caches only static assets. Test that signed-in pages are never cached.
- [x] Write a multi-stage `Dockerfile` (non-root, `HEALTHCHECK` on `/healthz`) and `compose.yaml` with the app, `postgres:18`, a named volume and an `.env.example` without real secrets.
- [x] Write `ci.yml` with separate parallel jobs for check and lint, unit, database, and browser tests, plus an image job that builds both platforms on native runners, starts the compose stack, waits for `/healthz`, signs up through `/setup`, restarts, checks the data survived, and prints idle memory for both containers. Fail over 250 MB.
- [x] Publish the image only from `main`, tagged with the commit hash and `latest`.
- [x] Write the README: what it is, quick start, every environment variable, Authelia client example with placeholder values, backup and restore with `pg_dump`.
- [x] Run every local check and test. Commit.
