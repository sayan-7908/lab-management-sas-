#!/usr/bin/env bash
# Daily PostgreSQL backup for College Code Hub.
#
# Creates a compressed custom-format pg_dump archive, verifies that the archive
# is readable, writes a SHA-256 checksum, and prunes backups older than the
# retention window. Never prints connection strings or passwords.
#
# Local mode (default) uses pg_dump from PATH with DATABASE_URL:
#   DATABASE_URL="postgresql://user:pass@host:5432/college_code_hub" \
#     BACKUP_DIR=/var/backups/college-code-hub \
#     BACKUP_RETENTION_DAYS=14 \
#     bash scripts/backup-postgres.sh
#
# Docker mode runs pg_dump inside the Compose `postgres` service:
#   bash scripts/backup-postgres.sh --docker
#
# Retention policy (documented in docs/production-operations.md):
#   - One backup per day (schedule via cron/systemd timer).
#   - Default retention: 14 days (BACKUP_RETENTION_DAYS).
#   - Keep at least the newest backup regardless of age.
#
# Exit codes: 0 success, 1 usage/validation error, 2 backup failure.

set -euo pipefail

MODE="local"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
PREFIX="${BACKUP_PREFIX:-college_code_hub}"
COMPOSE_FILES="${COMPOSE_FILES:-docker-compose.yml}"
DATABASE_URL="${DATABASE_URL:-}"

usage() {
  cat <<'EOF'
Usage: backup-postgres.sh [options]

Options:
  --docker                 Run pg_dump inside the Compose postgres service
  --output-dir DIR         Backup directory (default: $BACKUP_DIR or ./backups)
  --retention-days N       Delete backups older than N days (default: 14)
  --prefix NAME            Backup filename prefix (default: college_code_hub)
  --compose-files FILES    Compose file(s) for --docker (default: docker-compose.yml)
  -h, --help               Show this help

Local mode requires DATABASE_URL (or standard PG* libpq variables).
Docker mode requires the Compose postgres service to be running.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --docker)
      MODE="docker"
      shift
      ;;
    --output-dir)
      [ "$#" -ge 2 ] || { echo "error: --output-dir requires a value" >&2; exit 1; }
      BACKUP_DIR="$2"
      shift 2
      ;;
    --retention-days)
      [ "$#" -ge 2 ] || { echo "error: --retention-days requires a value" >&2; exit 1; }
      RETENTION_DAYS="$2"
      shift 2
      ;;
    --prefix)
      [ "$#" -ge 2 ] || { echo "error: --prefix requires a value" >&2; exit 1; }
      PREFIX="$2"
      shift 2
      ;;
    --compose-files)
      [ "$#" -ge 2 ] || { echo "error: --compose-files requires a value" >&2; exit 1; }
      COMPOSE_FILES="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || [ "$RETENTION_DAYS" -lt 1 ]; then
  echo "error: retention days must be a positive integer" >&2
  exit 1
fi
if ! [[ "$PREFIX" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "error: prefix may only contain letters, digits, dot, underscore, and dash" >&2
  exit 1
fi

# Prisma connection URLs may include the Prisma-only `schema=` query parameter,
# which libpq rejects. Strip only that parameter and preserve libpq options.
sanitize_pg_url() {
  local url="$1"
  if [[ "$url" == *"schema="* ]]; then
    url="$(printf '%s' "$url" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/\?&/?/; s/&&/&/g; s/[?&]$//')"
  fi
  printf '%s' "$url"
}

if [ "$MODE" = "local" ]; then
  if [ -z "$DATABASE_URL" ] && [ -z "${PGDATABASE:-}" ]; then
    echo "error: local mode requires DATABASE_URL (or PGDATABASE/PGHOST/PGUSER)" >&2
    exit 1
  fi
  if ! command -v pg_dump >/dev/null 2>&1; then
    echo "error: pg_dump not found in PATH" >&2
    exit 1
  fi
  if ! command -v pg_restore >/dev/null 2>&1; then
    echo "error: pg_restore not found in PATH (needed to verify the archive)" >&2
    exit 1
  fi
else
  if ! command -v docker >/dev/null 2>&1; then
    echo "error: docker not found in PATH" >&2
    exit 1
  fi
fi

umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
filename="${PREFIX}_${timestamp}.dump"
final_path="${BACKUP_DIR}/${filename}"
tmp_path="${BACKUP_DIR}/.${filename}.tmp.$$"

cleanup() {
  rm -f "$tmp_path"
}
trap cleanup EXIT

started_at="$(date +%s)"
echo "Starting PostgreSQL backup (${MODE} mode) -> ${final_path}"

set +e
if [ "$MODE" = "docker" ]; then
  # shellcheck disable=SC2086
  docker compose -f $COMPOSE_FILES exec -T postgres \
    pg_dump -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-college_code_hub}" \
    --format=custom --compress=6 --no-owner --no-privileges > "$tmp_path"
  status=$?
else
  if [ -n "$DATABASE_URL" ]; then
    pg_conn="$(sanitize_pg_url "$DATABASE_URL")"
    pg_dump --format=custom --compress=6 --no-owner --no-privileges \
      "$pg_conn" > "$tmp_path"
  else
    pg_dump --format=custom --compress=6 --no-owner --no-privileges > "$tmp_path"
  fi
  status=$?
fi
set -e

if [ "$status" -ne 0 ]; then
  echo "error: pg_dump failed with exit code ${status}" >&2
  exit 2
fi

if [ ! -s "$tmp_path" ]; then
  echo "error: pg_dump produced an empty archive" >&2
  exit 2
fi

if [ "$MODE" = "docker" ]; then
  # shellcheck disable=SC2086
  if ! docker compose -f $COMPOSE_FILES exec -T postgres \
    pg_restore --list < "$tmp_path" > /dev/null 2>&1; then
    echo "error: backup archive failed pg_restore --list validation" >&2
    exit 2
  fi
else
  if ! pg_restore --list "$tmp_path" > /dev/null 2>&1; then
    echo "error: backup archive failed pg_restore --list validation" >&2
    exit 2
  fi
fi

mv "$tmp_path" "$final_path"
chmod 600 "$final_path" 2>/dev/null || true

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$BACKUP_DIR" && sha256sum "$filename" > "${filename}.sha256")
elif command -v shasum >/dev/null 2>&1; then
  (cd "$BACKUP_DIR" && shasum -a 256 "$filename" > "${filename}.sha256")
else
  echo "warning: no sha256sum/shasum available; checksum not written" >&2
fi
chmod 600 "${final_path}.sha256" 2>/dev/null || true

# Retention: delete archives (and checksums) older than RETENTION_DAYS, but
# always keep the newest archive created by this run.
find "$BACKUP_DIR" -maxdepth 1 -type f -name "${PREFIX}_*.dump" \
  -mtime +"$RETENTION_DAYS" ! -name "$filename" -print -delete >/dev/null 2>&1 || true
find "$BACKUP_DIR" -maxdepth 1 -type f -name "${PREFIX}_*.dump.sha256" \
  -mtime +"$RETENTION_DAYS" ! -name "${filename}.sha256" -print -delete >/dev/null 2>&1 || true

size_bytes="$(wc -c < "$final_path" | tr -d ' ')"
elapsed="$(( $(date +%s) - started_at ))"
kept="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name "${PREFIX}_*.dump" | wc -l | tr -d ' ')"
echo "Backup complete: ${filename} (${size_bytes} bytes, ${elapsed}s, ${kept} archive(s) retained, retention ${RETENTION_DAYS}d)"
