#!/usr/bin/env bash
# Starts the compose stack from nothing and checks it: setup, restart, backup and restore,
# a non-root app and the memory both containers use when idle. Used by CI.
set -euo pipefail

export POSTGRES_PASSWORD=smoke-test-only
export ORIGIN=http://localhost:3000
APP_PORT=3000
PASSWORD='smoke test password'
LIMIT_MB=250
work=$(mktemp -d)

trap 'status=$?; [ $status -ne 0 ] && docker compose logs; docker compose down -v; rm -rf "$work"' EXIT

up() { docker compose up -d --wait --wait-timeout 120; }

# A form post as a browser would send it. Prints the status code.
post() {
	curl -sS -o "$work/body" -w '%{http_code}' -c "$work/cookies" -b "$work/cookies" \
		-H "Origin: $ORIGIN" -H 'Accept: text/html' \
		--data-urlencode "username=smoke" --data-urlencode "password=$PASSWORD" "$ORIGIN$1"
}

expect() {
	[ "$1" = "$2" ] || { echo "$3: expected $2, got $1" >&2; cat "$work/body" >&2 || true; exit 1; }
}

signs_in() {
	rm -f "$work/cookies"
	expect "$(post /login)" 303 'sign in'
	curl -sS -b "$work/cookies" "$ORIGIN/" | grep -q 'What are you ranking?'
}

up
expect "$(curl -sS "$ORIGIN/healthz")" ok 'health check'
expect "$(docker compose exec -T app id -u)" 1000 'the app user'

expect "$(docker inspect -f '{{.HostConfig.Memory}}' "$(docker compose ps -q app)")" 536870912 'memory limit'

# No form is near 64 KB, so a larger post is refused unread.
head -c 100000 /dev/zero | tr '\0' x >"$work/big"
expect "$(curl -sS -o "$work/body" -w '%{http_code}' -H "Origin: $ORIGIN" -H 'Accept: text/html' \
	--data-urlencode "username@$work/big" "$ORIGIN/login")" 413 'an oversized post'

# The proxy settings reach the app only when someone sets them.
for name in ADDRESS_HEADER XFF_DEPTH; do
	! docker compose exec -T app printenv "$name" || { echo "$name is set by default" >&2; exit 1; }
done
printf 'ADDRESS_HEADER=x-forwarded-for\nXFF_DEPTH=2\n' >"$work/proxy.env"
docker compose --env-file "$work/proxy.env" up -d --wait --wait-timeout 120
expect "$(docker compose exec -T app printenv ADDRESS_HEADER)" x-forwarded-for 'ADDRESS_HEADER'
expect "$(docker compose exec -T app printenv XFF_DEPTH)" 2 'XFF_DEPTH'
up

# The README's way of closing the app's port behind a proxy on the same machine.
outside=$(hostname -I | awk '{print $1}')
reaches() { curl -sS -o /dev/null --max-time 5 "http://$1:$APP_PORT/healthz"; }
reaches "$outside" || { echo "the default port should answer on $outside" >&2; exit 1; }
printf 'APP_PORT=127.0.0.1:3000\n' >"$work/loopback.env"
docker compose --env-file "$work/loopback.env" up -d --wait --wait-timeout 120
expect "$(docker compose port app 3000)" 127.0.0.1:3000 'the published address'
reaches 127.0.0.1 || { echo 'the loopback address should answer' >&2; exit 1; }
if reaches "$outside"; then echo "still reachable on $outside" >&2; exit 1; fi
up

expect "$(post /setup)" 303 'setup'
signs_in

# Stopping has to be clean: exit code 137 would mean Docker had to kill the app.
docker compose stop app
expect "$(docker inspect -f '{{.State.ExitCode}}' "$(docker compose ps -aq app)")" 0 'exit code on stop'

docker compose down
up
signs_in
echo 'Data survived a restart.'

# The backup and restore commands from the README.
docker compose exec -T db pg_dump -U pecking -d pecking --clean --if-exists >"$work/backup.sql"
docker compose down -v
docker compose up -d --wait db
docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U pecking -d pecking <"$work/backup.sql" >/dev/null
up
signs_in
echo 'Backup restored into an empty volume.'

echo 'Waiting 60 seconds before measuring idle memory.'
sleep 60
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' $(docker compose ps -q) | tee "$work/stats"
total=$(awk '{
	value = $2; unit = $2
	sub(/[A-Za-z]+$/, "", value); sub(/^[0-9.]+/, "", unit)
	factor = unit == "GiB" ? 1073741824 : unit == "MiB" ? 1048576 : unit == "KiB" ? 1024 : 1
	bytes += value * factor
} END { printf "%.0f", bytes / 1000000 }' "$work/stats")

summary="Idle memory on $(uname -m): ${total} MB of ${LIMIT_MB} MB allowed. $(tr '\n' ';' <"$work/stats")"
echo "$summary"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "$summary" >>"$GITHUB_STEP_SUMMARY"
echo "::notice title=Idle memory::$summary"
[ "$total" -le "$LIMIT_MB" ] || { echo 'Over the memory limit.' >&2; exit 1; }
