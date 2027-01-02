# Pecking Order

A self-hosted app for ranking anything by picking favorites, one pair at a time.

Add something to a topic, say whether you liked it, then answer "which did you prefer?" a few
times. Your list orders itself, and each item gets a score from its place in it. 100 items in a
group take 7 questions at most.

- **Topics** you define: restaurants, movies, books, anything, each with a few extra fields.
- **Score or mood.** See ratings as a number or as a positive, neutral or negative face, whichever
  you choose under **Account**. Lists too short for scores show faces to everyone.
- **Search** a list of 10 or more by name, original title or extra field, forgiving case, accents
  and punctuation.
- **Rate or save from a card** on somebody else's list, and come back to where you were.
- **Ranked and want-to-try lists**, filtered by those fields, with notes and dates. Each ranking
  says how long ago it was made, and the list sorts by that, to find old opinions worth another look.
- **You sure?** puts what you have ranked head to head again, a pair at a time. Each answer is
  saved as you give it and can be taken back, and picking the lower one moves it up.
- **Suggestions while you type**, so nothing gets added twice. They forgive typos and accents.
- **Films from [TMDB](#films-from-tmdb)**, if you want: pick one and its release year, director
  and poster come with it.
- **Books from [Open Library](#books-from-open-library)**, if you want: pick one and its author,
  first published year and cover come with it.
- **Compare** your list with someone else's.
- **For a household or a group of friends.** Passwords or single sign-on. No open sign-up.
- **Installable** on a phone from the browser. It needs a connection.

It runs as one app container plus Postgres, on `linux/amd64` and `linux/arm64` (such as a
Raspberry Pi), and uses under 250 MB of memory when idle. See [the design](docs/design.html), and
[the design of suggestions and TMDB](docs/find-and-tmdb-design.html).

## Quick start

You need Docker with Compose.

```sh
git clone <this repository>
cd pecking-order
cp .env.example .env    # set POSTGRES_PASSWORD, and ORIGIN if not on localhost
docker compose up -d --build
```

Open the address in `ORIGIN` (by default <http://localhost:3000>). The first visit asks you to
create the admin account. Add other people under **Admin → People**.

**Finish `/setup` before you expose the app.** Until the first account exists, whoever reaches
that page becomes the admin.

`ORIGIN` has to be exactly what people type, including the port: forms sent from any other
address are refused. To reach the app from other devices, put it behind a reverse proxy that
serves HTTPS and set `ORIGIN=https://rank.example.com`. Phones only install it over HTTPS.
**Set the proxy up as in [Behind a reverse proxy](#behind-a-reverse-proxy)**, or one stranger can
block everyone's password sign-in.

Instead of building, you can use the image published from `main`,
`ghcr.io/<owner>/pecking-order`: set `PECKING_ORDER_IMAGE` in `.env`, then run
`docker compose up -d --no-build`. Every merge to `main` is a
[release](../../releases) with its own version, such as `0.4.0`, so tools like Renovate can keep it up
to date. The image is also tagged `latest` and by commit hash.

The database is migrated when the app starts, so updating is `git pull` and the same
`docker compose up` command. Back up first.

**Running your own Postgres?** The app uses the `pg_trgm` extension for suggestions and adds it
itself. Postgres ships it and lets the database's owner add it; a managed or locked-down server
has to allow it.

## Films from TMDB

A topic such as Movies can search [The Movie Database](https://www.themoviedb.org) as you type.
It is off until you set it up, and each installation uses its own key.

1. Make a free TMDB account and ask for an API key in its
   [account settings](https://www.themoviedb.org/settings/api). TMDB's free use is for
   non-commercial purposes; read [its terms](https://www.themoviedb.org/api-terms-of-use).
2. Under **Admin → Connections**, paste the API key or the read access token. The app checks it
   with TMDB before saving it, and never shows it again. No restart is needed.
3. Turn it on for a topic: **Connections** offers a button for each topic without a source, or
   set **Source** to **TMDB** when you edit the topic under **Admin → Topics**. The topic gets
   Release year and Director fields if it has none.

Films you added earlier can be linked from their page with **Find on TMDB**. Their names,
rankings and notes stay.

- **The key** is stored unencrypted in the database, so **your backups contain it**. Keep them
  private. You can replace the key at any time.
- **Six months.** TMDB doesn't allow keeping its data longer, so the app fetches each film again
  about every five months. If it can't for too long (the key was removed or refused, or TMDB was
  out of reach), it clears the film's poster and original title, and the release year and director that
  came from TMDB, before six months are up. It keeps the name, rankings, notes and anything you
  typed. Where TMDB's release year or director had taken the place of one you typed, yours comes
  back, as it does if TMDB withdraws its value.
- **Unlinking** a film by hand does the same: the poster and TMDB's release year and director go,
  and what you had typed comes back.
- **Posters** load straight from TMDB's image server (`image.tmdb.org`), so the browsers of the
  people using your app contact TMDB. The app stores no copies.
- **What is typed** into the add box of such a topic is sent to TMDB by your server, without the
  person's name or account.

## Books from Open Library

A topic such as Books can search [Open Library](https://openlibrary.org) as you type. It needs no
account or key, and is off until you turn it on: set **Source** to **Open Library** under
**Admin → Topics**, or use the button under **Admin → Connections**. The topic gets Author and First
published fields if it has none. Books you added earlier can be linked with **Find on Open
Library**.

- **Contact email** (optional, under **Admin → Connections**). Open Library asks apps to say who
  runs them, and then allows 3 requests a second instead of 1. It is sent with every request.
- **What is typed** into the add box of such a topic is sent to Open Library by your server,
  without the person's name or account.
- **Covers** load straight from `covers.openlibrary.org`, so the browsers of the people using your
  app contact it. The app stores no copies.
- **Titles** are English where Open Library has an English edition. A search can list the original
  title, and adding the book takes the English one.
- **Rolling back** to a version without books shows covers as placeholders, and a book topic can't
  be edited until its source is None.

## Settings

With Compose, set these in `.env`. An empty value counts as unset.

| Variable              | Default                                | Meaning                                                               |
| --------------------- | -------------------------------------- | --------------------------------------------------------------------- |
| `POSTGRES_PASSWORD`   | required                               | Password of the Compose database. Letters and digits only.            |
| `ORIGIN`              | `http://localhost:3000`                | The address of the app. `https` also marks the session cookie secure. |
| `APP_PORT`            | `3000`                                 | Port Compose publishes, or `address:port`.                            |
| `PECKING_ORDER_IMAGE` | `pecking-order`                        | Image Compose builds or pulls.                                        |
| `PASSWORD_LOGIN`      | `true`, or `false` with single sign-on | Whether people can sign in with a password.                           |
| `OIDC_ISSUER`         | unset                                  | Address of your OpenID Connect provider.                              |
| `OIDC_CLIENT_ID`      | unset                                  | Client ID registered with the provider.                               |
| `OIDC_CLIENT_SECRET`  | unset                                  | Its secret, in plain text.                                            |
| `OIDC_NAME`           | `SSO`                                  | Shown on the button: "Sign in with …".                                |
| `OIDC_ADMIN_GROUP`    | `admins`                               | Members of this group are admins.                                     |
| `ADDRESS_HEADER`      | unset                                  | Header your reverse proxy puts the client address in. See below.      |
| `XFF_DEPTH`           | `1`                                    | How many proxies add to `X-Forwarded-For`. See below.                 |

Running the app without Compose, also set:

| Variable       | Default   | Meaning                                       |
| -------------- | --------- | --------------------------------------------- |
| `DATABASE_URL` | required  | `postgres://user:password@host:5432/database` |
| `PORT`         | `3000`    | Port the app listens on.                      |
| `HOST`         | `0.0.0.0` | Address it listens on.                        |

## Behind a reverse proxy

Password sign-in is limited to 5 failures per username and client address, and 30 failures per
client address across all names, each per 15 minutes. IPv6 addresses are counted by /64.

Behind a proxy the app only sees the proxy's address, so **unless you set these, everyone shares
one limit**: one person's wrong guesses can stop others from signing in.

- `ADDRESS_HEADER=x-forwarded-for` reads the address from that header. With several proxies in a
  row, set `XFF_DEPTH` to their number; the app counts that many entries from the right.
- With a header your proxy overwrites with a single address, such as `X-Real-IP`, name that one
  instead and leave `XFF_DEPTH` out.

**Set them only if every request comes through a proxy that sets the header, and get the depth
right. A wrong setting lets clients fake their address** and guess without limit. If people can
also reach the app's port directly, don't set them. Leave a line out rather than leaving it
empty.

### Close the app's port

Compose publishes the app's port on every network interface. With the proxy on the same machine,
publish it on the loopback address only, in `.env`, and point the proxy there:

```sh
APP_PORT=127.0.0.1:3000
```

Then run `docker compose up -d` again. Use Docker 28 or newer: older versions can still let
machines on the same network reach such a port. A proxy that runs in a container can't reach the
host's loopback address; connect it to the app's Compose network instead. A proxy on another
machine needs the port published, so allow only that machine through your firewall.

## Single sign-on

Any OpenID Connect provider works. The app uses the authorization code flow with PKCE, sends the
client secret with `client_secret_basic`, asks for `openid profile email groups`, and reads the
name and groups from the userinfo endpoint. The redirect URI is `ORIGIN` followed by
`/auth/callback`.

For [Authelia](https://www.authelia.com/), make a secret and its hash:

```sh
authelia crypto hash generate pbkdf2 --variant sha512 --random --random.length 72 --random.charset rfc3986
```

Put the hash in Authelia's configuration:

```yaml
identity_providers:
  oidc:
    clients:
      - client_id: 'pecking-order'
        client_name: 'Pecking Order'
        client_secret: '$pbkdf2-sha512$REPLACE_WITH_THE_DIGEST'
        public: false
        authorization_policy: 'one_factor'
        require_pkce: true
        pkce_challenge_method: 'S256'
        redirect_uris:
          - 'https://rank.example.com/auth/callback'
        scopes: ['openid', 'profile', 'email', 'groups']
        response_types: ['code']
        grant_types: ['authorization_code']
        token_endpoint_auth_method: 'client_secret_basic'
```

And the plain secret in `.env`:

```sh
ORIGIN=https://rank.example.com
OIDC_ISSUER=https://auth.example.com
OIDC_CLIENT_ID=pecking-order
OIDC_CLIENT_SECRET=the-random-password-from-the-command
OIDC_NAME=Authelia
```

- An account is created at someone's first sign-in. It is matched by the provider's subject only,
  so it is never linked to a password account with the same name.
- The provider decides the admin role at every sign-in.
- Removing someone at the provider takes effect only at their next sign-in, and a session in use
  keeps renewing. To remove them now, disable them under **Admin → People**.
- Disabling someone under **Admin → People** signs them out and keeps them out.
- With single sign-on, password sign-in is off. Set `PASSWORD_LOGIN=true` to keep both.

## Backup and restore

Everything is in the database. Back it up with `pg_dump`:

```sh
docker compose exec -T db pg_dump -U pecking -d pecking --clean --if-exists > backup.sql
```

To restore, stop the app, load the file and start again:

```sh
docker compose stop app
docker compose up -d --wait db
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U pecking -d pecking < backup.sql
docker compose up -d
```

The backup holds password hashes, everyone's notes and your [TMDB key](#films-from-tmdb) if you
set one, so keep it somewhere private.

## Development

You need Node 22.17 or newer. Tests and local development use an embedded Postgres 18, so Docker
is not needed.

```sh
npm ci
npm run db:dev                 # in one terminal; prints DATABASE_URL
DATABASE_URL=… npm run dev     # in another
```

| Command               | What it does                                    |
| --------------------- | ----------------------------------------------- |
| `npm run check`       | Type checks.                                    |
| `npm run lint`        | Prettier and ESLint.                            |
| `npm run test:unit`   | Matchup engine, scores and settings.            |
| `npm run test:db`     | Services, sign-in and route guards on Postgres. |
| `npm run test:e2e`    | Builds, then browser tests at 390×844.          |
| `npm run db:generate` | Writes a migration after a schema change.       |

The three test commands can run at the same time. Before the first browser test, run
`npx playwright install chromium`. `scripts/smoke.sh` checks the Compose stack; it needs Docker
and deletes the stack's data.

TypeScript is held at 6.0, because `typescript-eslint` does not support 7 yet.

## License

[MIT](LICENSE)
