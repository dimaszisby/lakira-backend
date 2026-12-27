#!/usr/bin/env bash
# image-smoke.sh — build the production image and prove it runs (ADR-0055).
#
# Usage:
#   npm run docker:smoke
#   SMOKE_IMAGE=some:tag npm run docker:smoke   # test an existing image, skip the build
#
# What it checks:
#   1. The production Dockerfile builds.
#   2. The image runs as a non-root user.
#   3. It carries runtime dependencies only, no package manager (ADR-0147), and
#      bcrypt's native binary loads.
#   4. It defaults to NODE_ENV=production (ADR-0050): a production-unsafe switch
#      is refused at startup when NODE_ENV is not set.
#   5. In production mode it serves /health and /ready against Postgres (over
#      TLS, as production connects) and Redis, and refuses plain HTTP.
#   6. It stops cleanly on SIGTERM.
#   7. With no APP_NAME it is named after its own package (ADR-0060).
#   8. The worker, dist/worker.js, starts in production mode, consumes every work
#      queue of a real broker, and stops cleanly on SIGTERM (audit 2026-11-14 Y63).
#
# It needs only Docker and curl. Postgres, Redis and RabbitMQ are throwaway containers on
# a private network; nothing is published except the app, on a random localhost
# port. Everything it creates is removed on exit, pass or fail. It does not use
# the Compose stack or any .env file.

set -euo pipefail

cd "$(dirname "$0")/.."

PREFIX="image-smoke-$$"
NETWORK="${PREFIX}-net"
PG="${PREFIX}-pg"
REDIS="${PREFIX}-redis"
MQ="${PREFIX}-mq"
APP="${PREFIX}-app"
WORKER="${PREFIX}-worker"

IMAGE="${SMOKE_IMAGE:-}"
RELEASE="${APP_RELEASE:-smoke-$$}"
WAIT_SECONDS="${SMOKE_WAIT_SECONDS:-60}"

# Keep in step with docker-compose.yml and backend-ci.yml.
POSTGRES_IMAGE="postgres:18"
REDIS_IMAGE="redis:7-alpine"
RABBITMQ_IMAGE="rabbitmq:3.13-management-alpine"

# Production refuses RabbitMQ's default guest login, so the broker gets its own.
MQ_USER="smoke"
MQ_PASSWORD="smoke-only-not-a-secret"

DB_USER="smoke"
DB_PASSWORD="smoke-only-not-a-secret"
DB_NAME="smoke"

# Enough to pass startup validation in production mode. Nothing here is a real
# credential, and the smoke sends no email. Production refuses a JWT_SECRET
# shorter than 32 characters, so this one is padded past that, and a loopback
# FRONTEND_*_URL (#530), so none of these is.
APP_ENV=(
  -e "JWT_SECRET=smoke-only-not-a-secret-padded-past-32-characters"
  -e "DB_HOST=${PG}"
  -e "DB_PORT=5432"
  -e "DB_USER=${DB_USER}"
  -e "DB_PASSWORD=${DB_PASSWORD}"
  -e "DB_NAME=${DB_NAME}"
  -e "REDIS_URL=redis://${REDIS}:6379"
  -e "EMAIL_PROVIDER=resend"
  -e "RESEND_API_KEY=smoke-only-not-a-secret"
  -e "FRONTEND_VERIFY_URL=https://smoke.invalid/verify-email"
  -e "FRONTEND_RESET_URL=https://smoke.invalid/reset-password"
  -e "FRONTEND_INVITE_URL=https://smoke.invalid/invites/accept"
  -e "FRONTEND_EMAIL_CHANGE_URL=https://smoke.invalid/confirm-email-change"
  -e "APP_RELEASE=${RELEASE}"
  -e "PORT=5000"
)

cleanup() {
  docker rm -fv "$APP" "$WORKER" "$PG" "$REDIS" "$MQ" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
}
trap cleanup EXIT

pass() {
  echo "[image-smoke] PASS  $1"
}

fail() {
  echo "[image-smoke] FAIL  $1" >&2
  if [[ -n "${2:-}" ]]; then
    echo "$2" >&2
  fi
  if docker inspect "$APP" >/dev/null 2>&1; then
    echo "[image-smoke] ---- app container log (last 60 lines) ----" >&2
    docker logs --tail 60 "$APP" >&2 2>&1 || true
  fi
  if docker inspect "$WORKER" >/dev/null 2>&1; then
    echo "[image-smoke] ---- worker container log (last 60 lines) ----" >&2
    docker logs --tail 60 "$WORKER" >&2 2>&1 || true
  fi
  exit 1
}

# Any command that fails outside a check (a pull, a docker run) still ends in a
# FAIL line and the app log, instead of a silent exit. Deliberately without
# `set -E`: inherited by command substitutions, the trap would also fire for
# the failures the checks below expect and handle.
trap 'fail "unexpected error at line ${LINENO}"' ERR

in_image() {
  docker run --rm --entrypoint sh "$IMAGE" -c "$1"
}

# ---------------------------------------------------------------------------
# 1. Build
# ---------------------------------------------------------------------------
if [[ -z "$IMAGE" ]]; then
  # Left in place afterwards on purpose: the next build reuses its layers, the one
  # that updates Alpine's packages too. CI starts with none, and so does
  # `npm run docker:build`.
  IMAGE="image-smoke:local"
  echo "[image-smoke] building ${IMAGE} from ./Dockerfile"
  docker build -t "$IMAGE" . || fail "1. image builds"
  pass "1. image builds"
else
  docker image inspect "$IMAGE" >/dev/null 2>&1 ||
    fail "1. image exists" "SMOKE_IMAGE=${IMAGE} is not a local image"
  pass "1. image exists (SMOKE_IMAGE=${IMAGE}, build skipped)"
fi

# ---------------------------------------------------------------------------
# 2. Non-root
# ---------------------------------------------------------------------------
uid="$(in_image 'id -u')"
[[ "$uid" != "0" ]] || fail "2. runs as a non-root user" "id -u is 0"
pass "2. runs as a non-root user (uid ${uid})"

# ---------------------------------------------------------------------------
# 3. Runtime dependencies only, native modules present
# ---------------------------------------------------------------------------
in_image 'test -f dist/server.js' ||
  fail "3. runtime dependencies only" "dist/server.js is missing"
in_image 'test ! -e node_modules/typescript' ||
  fail "3. runtime dependencies only" "devDependencies are installed (typescript found)"
managers="$(in_image 'for m in npm npx yarn yarnpkg corepack; do command -v "$m"; done; ls -d /usr/local/lib/node_modules /opt/yarn-* 2>/dev/null; true')"
[[ -z "$managers" ]] ||
  fail "3. runtime dependencies only" "a package manager is installed: ${managers//$'\n'/ }"
in_image "node -e \"require('bcrypt').hashSync('smoke', 4)\"" ||
  fail "3. runtime dependencies only" "bcrypt's native binary does not load"
pass "3. runtime dependencies only, no package manager, bcrypt loads"

# ---------------------------------------------------------------------------
# 4. Defaults to production (ADR-0050)
# ---------------------------------------------------------------------------
# No NODE_ENV is passed. If the image defaulted to development, this switch
# would be accepted and the process would go on to fail on the database instead.
if refusal="$(docker run --rm "${APP_ENV[@]}" -e DISABLE_RATE_LIMITING=true "$IMAGE" 2>&1)"; then
  fail "4. defaults to NODE_ENV=production" "started with DISABLE_RATE_LIMITING=true"
else
  refusal_status=$?
fi
grep -q "DISABLE_RATE_LIMITING cannot be true when NODE_ENV=production" <<<"$refusal" ||
  fail "4. defaults to NODE_ENV=production" \
    "exited ${refusal_status}, but not with the ADR-0036 refusal:
$(tail -n 15 <<<"$refusal")"
pass "4. defaults to NODE_ENV=production (unsafe switch refused)"

# ---------------------------------------------------------------------------
# 5. Serves in production mode
# ---------------------------------------------------------------------------
docker network create "$NETWORK" >/dev/null

# Production mode connects over TLS and verifies the certificate (src/config/db.ts),
# and refuses DB_SSL_REJECT_UNAUTHORIZED=false. So the server mints a CA of its own
# at start, and a certificate for its container name signed by it; the app is given
# that CA as DB_SSL_CA (database-tls-and-staging-refusals D-04).
PG_TLS_DIR=/var/lib/postgresql/smoke-tls
docker run -d --name "$PG" --network "$NETWORK" \
  -e "POSTGRES_USER=${DB_USER}" \
  -e "POSTGRES_PASSWORD=${DB_PASSWORD}" \
  -e "POSTGRES_DB=${DB_NAME}" \
  -e "TLS_HOST=${PG}" \
  -e "TLS_DIR=${PG_TLS_DIR}" \
  --entrypoint sh "$POSTGRES_IMAGE" -c '
    set -e
    mkdir -p "$TLS_DIR" && cd "$TLS_DIR"
    openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=image-smoke-ca" \
      -keyout ca.key -out ca.pem 2>/dev/null
    openssl req -newkey rsa:2048 -nodes -subj "/CN=$TLS_HOST" \
      -keyout server.key -out server.csr 2>/dev/null
    printf "subjectAltName=DNS:%s\n" "$TLS_HOST" > server.ext
    openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial \
      -days 1 -extfile server.ext -out server.pem 2>/dev/null
    chown -R postgres:postgres "$TLS_DIR" && chmod 600 server.key ca.key
    exec docker-entrypoint.sh postgres -c ssl=on \
      -c ssl_cert_file="$TLS_DIR/server.pem" -c ssl_key_file="$TLS_DIR/server.key"
  ' >/dev/null
docker run -d --name "$REDIS" --network "$NETWORK" "$REDIS_IMAGE" >/dev/null
# Started now for check 8, so the broker boots while the server is checked.
docker run -d --name "$MQ" --network "$NETWORK" \
  -e "RABBITMQ_DEFAULT_USER=${MQ_USER}" \
  -e "RABBITMQ_DEFAULT_PASS=${MQ_PASSWORD}" \
  "$RABBITMQ_IMAGE" >/dev/null

# Over TCP on purpose: the init-time server listens on the socket only, so this
# cannot pass before the real server is up.
deadline=$((SECONDS + WAIT_SECONDS))
until docker exec "$PG" pg_isready -q -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME"; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$PG")" == "true" ]] ||
    fail "5. serves in production mode" "Postgres exited:
$(docker logs --tail 20 "$PG" 2>&1)"
  ((SECONDS < deadline)) || fail "5. serves in production mode" \
    "Postgres was not ready within ${WAIT_SECONDS}s:
$(docker logs --tail 20 "$PG" 2>&1)"
  sleep 1
done

# Without that CA the certificate cannot be verified, and startup must fail on it:
# proof that verification is on, not merely that TLS is.
if unverified="$(docker run --rm --network "$NETWORK" "${APP_ENV[@]}" "$IMAGE" 2>&1)"; then
  fail "5. serves in production mode" "started against an unverifiable certificate"
fi
grep -qiE "self.signed|certificate" <<<"$unverified" ||
  fail "5. serves in production mode" "startup failed, but not on the certificate:
$(tail -n 5 <<<"$unverified")"

APP_ENV+=(-e "DB_SSL_CA=$(docker exec "$PG" cat "${PG_TLS_DIR}/ca.pem")")

docker run -d --name "$APP" --network "$NETWORK" -p 127.0.0.1::5000 \
  "${APP_ENV[@]}" "$IMAGE" >/dev/null
port="$(docker port "$APP" 5000/tcp | head -n 1 | sed 's/.*://')"
base="http://127.0.0.1:${port}/api/v1"

# Production mode refuses plain HTTP; a TLS-terminating proxy sets this header.
https=(-H "X-Forwarded-Proto: https")

deadline=$((SECONDS + WAIT_SECONDS))
until health="$(curl -fsS --max-time 5 "${https[@]}" "${base}/health" 2>/dev/null)"; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$APP")" == "true" ]] ||
    fail "5. serves in production mode" "the container exited during startup"
  ((SECONDS < deadline)) ||
    fail "5. serves in production mode" "/health did not answer within ${WAIT_SECONDS}s"
  sleep 1
done

grep -q '"environment":"production"' <<<"$health" ||
  fail "5. serves in production mode" "/health does not report production: ${health}"
grep -qF "\"release\":\"${RELEASE}\"" <<<"$health" ||
  fail "5. serves in production mode" "/health does not report release ${RELEASE}: ${health}"

# /health answers as soon as the server listens; Redis may still be connecting,
# so /ready is retried rather than asked once.
ready=""
until ready="$(curl -sS --max-time 10 "${https[@]}" "${base}/ready" 2>/dev/null)" &&
  grep -q '"db":"ok"' <<<"$ready" && grep -q '"redis":"ok"' <<<"$ready"; do
  ((SECONDS < deadline)) ||
    fail "5. serves in production mode" "/ready is not ok after ${WAIT_SECONDS}s: ${ready}"
  sleep 1
done

# Plain HTTP is refused, and redirected nowhere; the probes still answer it, for a
# platform health check that sends no X-Forwarded-Proto (error-envelope-residuals D-10).
plain="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "${base}/auth/profile")"
[[ "$plain" == "403" ]] ||
  fail "5. serves in production mode" "plain HTTP answered ${plain}, expected 403"
plain_probe="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "${base}/health")"
[[ "$plain_probe" == "200" ]] ||
  fail "5. serves in production mode" "/health over plain HTTP answered ${plain_probe}, expected 200"
pass "5. serves in production mode (/health, /ready, plain HTTP refused; release ${RELEASE})"

# ---------------------------------------------------------------------------
# 6. Stops cleanly
# ---------------------------------------------------------------------------
# A process that ignores SIGTERM is killed when the grace period ends and
# reports 137.
docker stop -t 20 "$APP" >/dev/null
exit_code="$(docker inspect -f '{{.State.ExitCode}}' "$APP")"
[[ "$exit_code" == "0" ]] ||
  fail "6. stops cleanly on SIGTERM" "exit code ${exit_code}"
pass "6. stops cleanly on SIGTERM (exit 0)"

# ---------------------------------------------------------------------------
# 7. Named after its own package
# ---------------------------------------------------------------------------
# APP_ENV sets no APP_NAME and the image has no .env, which is how a fork is
# deployed when nobody sets the variable. Every log line carries the name as
# `service`; the stopped container's log is still readable.
package_name="$(in_image 'node -p "require(\"./package.json\").name.replace(/^@[^\/]+\//, \"\")"')"
[[ -n "$package_name" ]] ||
  fail "7. named after its own package" "the image's package.json has no name"
app_log="$(docker logs "$APP" 2>&1)"
grep -qF "\"service\":\"${package_name}\"" <<<"$app_log" ||
  fail "7. named after its own package" "no log line carries \"service\":\"${package_name}\""
pass "7. named after its own package with no APP_NAME (service ${package_name})"

# ---------------------------------------------------------------------------
# 8. The worker starts, consumes, and stops cleanly (audit 2026-11-14 Y63)
# ---------------------------------------------------------------------------
# Nothing else starts dist/worker.js from the image. "Ready" is logged once its
# consumers are set up, which can be before the broker connection settles, so the
# proof that it consumes is on the broker's side: every work queue has a consumer.
# Retry and parking queues are consumed by nobody, by design.
deadline=$((SECONDS + WAIT_SECONDS))
until docker exec "$MQ" rabbitmq-diagnostics -q check_port_connectivity >/dev/null 2>&1; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$MQ")" == "true" ]] ||
    fail "8. the worker consumes" "RabbitMQ exited:
$(docker logs --tail 20 "$MQ" 2>&1)"
  ((SECONDS < deadline)) || fail "8. the worker consumes" \
    "RabbitMQ was not ready within ${WAIT_SECONDS}s"
  sleep 1
done

docker run -d --name "$WORKER" --network "$NETWORK" "${APP_ENV[@]}" \
  -e "RABBITMQ_ENABLED=true" \
  -e "RABBITMQ_URL=amqp://${MQ_USER}:${MQ_PASSWORD}@${MQ}:5672" \
  "$IMAGE" node --import ./dist/instrument.js dist/worker.js >/dev/null

deadline=$((SECONDS + WAIT_SECONDS))
work_queues=""
idle_queues="none"
until [[ -n "$work_queues" && -z "$idle_queues" ]]; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$WORKER")" == "true" ]] ||
    fail "8. the worker consumes" "the worker exited during startup"
  ((SECONDS < deadline)) || fail "8. the worker consumes" \
    "not every work queue had a consumer after ${WAIT_SECONDS}s; without one: ${idle_queues:-none declared}
---- RabbitMQ log (last 20 lines) ----
$(docker logs --tail 20 "$MQ" 2>&1)"
  sleep 1
  queues="$(docker exec "$MQ" rabbitmqctl -q list_queues name consumers 2>/dev/null |
    grep -vE '\.retry\.|\.parking\.' || true)"
  work_queues="$(awk 'NF == 2 && $2 ~ /^[0-9]+$/ { print $1 }' <<<"$queues")"
  idle_queues="$(awk 'NF == 2 && $2 == "0" { print $1 }' <<<"$queues" | tr '\n' ' ')"
done
# Read whole first: grep -q stops early, and under pipefail the writer's SIGPIPE
# would fail the check.
worker_log="$(docker logs "$WORKER" 2>&1)"
grep -qF "[WORKER] Ready. Waiting for messages." <<<"$worker_log" ||
  fail "8. the worker consumes" "the worker never logged that it was ready"

docker stop -t 20 "$WORKER" >/dev/null
worker_exit="$(docker inspect -f '{{.State.ExitCode}}' "$WORKER")"
[[ "$worker_exit" == "0" ]] ||
  fail "8. the worker consumes" "the worker stopped with exit code ${worker_exit}"
pass "8. the worker consumes $(wc -w <<<"$work_queues" | tr -d ' ') work queues and stops cleanly (exit 0)"

echo "[image-smoke] all checks passed for ${IMAGE}"
