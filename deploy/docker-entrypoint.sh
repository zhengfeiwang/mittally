#!/bin/sh
set -eu

DB_PATH="${DATABASE_PATH:-/data/mittally.sqlite}"
CONFIG_PATH="${LITESTREAM_CONFIG:-/app/deploy/litestream.yml}"

# If PostgreSQL mode is active (DATABASE_URL set) or no Litestream replica is configured,
# run the application directly.
if [ -n "${DATABASE_URL:-}" ] || [ -z "${LITESTREAM_REPLICA_URL:-}" ]; then
	exec "$@"
fi

mkdir -p "$(dirname "$DB_PATH")"

# Restore the latest SQLite database from object storage on fresh container boot.
if [ ! -f "$DB_PATH" ]; then
	echo "[entrypoint] Restoring SQLite database from Litestream replica..."
	litestream restore -if-replica-exists -config "$CONFIG_PATH" "$DB_PATH"
fi

echo "[entrypoint] Starting app under Litestream replication..."
exec litestream replicate -config "$CONFIG_PATH" -exec "$*"
