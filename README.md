# Pecking Order

A self-hosted app for ranking anything by picking favorites, one pair at a time.

Add something to a topic, say whether you liked it, then answer "which did you prefer?" a few
times. Your list orders itself, and each item gets a score from its place in it. 100 items in a
group take 7 questions at most.

- **Topics** you define: restaurants, movies, books, anything, each with a few extra fields.
- **Ranked and want-to-try lists**, filtered by those fields, with notes and dates.
- **Compare** your list with someone else's.
- **For a household or a group of friends.** Passwords or single sign-on. No open sign-up.
- **Installable** on a phone from the browser. It needs a connection.

It runs as one app container plus Postgres, on `linux/amd64` and `linux/arm64` (such as a
Raspberry Pi), and uses under 250 MB of memory when idle. See [the design](docs/design.html).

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
`ghcr.io/<owner>/pecking-order`, tagged `latest` and by commit hash: set
`PECKING_ORDER_IMAGE` in `.env`, then run `docker compose up -d --no-build`.

The database is migrated when the app starts, so updating is `git pull` and the same
`docker compose up` command.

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

The backup holds password hashes and everyone's notes, so keep it somewhere private.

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
