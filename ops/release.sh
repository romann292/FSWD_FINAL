#!/usr/bin/env bash
# Backs up, migrates, launches, rehearses, and restores the last good release.
set -euo pipefail
: "${IMAGE:?provide an immutable image reference}"
: "${RELEASE:?provide the release identifier}"
: "${RELEASE_DIR:?private path on release host}"
mkdir -p "$RELEASE_DIR"
cp "$RELEASE_DIR/.env" .env
previous=$(cat "$RELEASE_DIR/active" 2>/dev/null || true)
launch() {
  export IMAGE="$1" RELEASE="$2"
  # Waits for migrate to finish before either replica starts.
  docker compose -p umbra up -d --no-build --wait --wait-timeout 150 || return 1
  docker compose -p umbra exec -T edge nginx -s reload || return 1
  curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:8080/health | grep -F "\"release\":\"$2\"" || return 1
  BASE_URL=http://127.0.0.1:8080 node --env-file=.env scripts/rehearsal.cjs || return 1
}
docker pull "$IMAGE"
if [ -n "$previous" ]; then
  docker compose -p umbra exec -T db pg_dump -U sky -Fc sky > "$RELEASE_DIR/before-$RELEASE.dump"
fi
if launch "$IMAGE" "$RELEASE"; then
  printf '%s %s\n' "$IMAGE" "$RELEASE" > "$RELEASE_DIR/active"
else
  echo "Release $RELEASE failed; restoring ${previous:-nothing}" >&2
  if [ -n "$previous" ]; then launch $previous; fi
  exit 1
fi
