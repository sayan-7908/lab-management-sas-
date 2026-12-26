#!/usr/bin/env bash
# Restore a College Code Hub PostgreSQL backup created by backup-postgres.sh.
#
# Verifies the SHA-256 checksum (when present), validates the archive, restores
# it with pg_restore, and prints row counts from key tables to confirm the
# restore. Never prints connection strings or passwords.
#
# Local mode (default) restores into TARGET_DATABASE_URL:
#   TARGET_DATABASE_URL="postgresql://user:pass@host:5432/college_code_hub_restore" \
#     bash scripts/restore-postgres.sh backups/college_code_hub_20261225T120000Z.dump
#
# Docker mode restores into a database inside the Compose `postgres` service:
#   bash scripts/restore-postgres.sh --docker --database college_code_hub_restore \
#     backups/college_code_hub_20261225T120000Z.dump
#
# By default the target database must be empty/fresh. Pass --clean to drop
# existing objects first (destructive; use with care).
#
# Exit codes: 0 success, 1 usage/validation error, 2 restore failure.

set -euo pipefail

MODE="local"
BACKUP_FILE=""
TARGET_DATABASE_URL="${TARGET_DATABASE_URL:-}"
DOCKER_DATABASE=""
CLEAN=0
SKIP_CHECKSUM=0
SKIP_VERIFY=0
COMPOSE_FILES="${COMPOSE_FILES:-docker-compose.yml}"

usage() {
  cat <<'EOF'
Usage: restore-postgres.sh [options] <backup-file>

Options:
  --docker                 Restore inside the Compose postgres service
  --database NAME          Target database for --docker mode (required)
  --target-url URL         Target database URL for local mode (or TARGET_DATABASE_URL)
  --clean                  Drop existing objects before restoring (destructive)
  --skip-checksum          Do not verify the .sha256 file
  --skip-verify            Skip post-restore row count verification
  --compose-files FILES    Compose file(s) for --docker (default: docker-compose.yml)
  -h, --help               Show this help
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --docker)
      MODE="docker"
      shift
      ;;
    --database)
      [ "$#" -ge 2 ] || { echo "error: --database requires a value" >&2; exit 1; }
      DOCKER_DATABASE="$2"
      shift 2
      ;;
    --target-url)
      [ "$#" -ge 2 ] || { echo "error: --target-url requires a value" >&2; exit 1; }
      TARGET_DATABASE_URL="$2"
      shift 2
      ;;
    --clean)
      CLEAN=1
      shift
      ;;
    --skip-checksum)
      SKIP_CHECKSUM=1
      shift
      ;;
    --skip-verify)
      SKIP_VERIFY=1
      shift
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
    -*)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [ -n "$BACKUP_FILE" ]; then
        echo "error: only one backup file may be specified" >&2
        exit 1
      fi
      BACKUP_FILE="$1"
      shift
      ;;
  esac
done

if [ -z "$BACKUP_FILE" ]; then
  echo "error: backup file is required" >&2
  usage >&2
  exit 1
fi
if [ ! -f "$BACKUP_FILE" ]; then
  echo "error: backup file not found: $BACKUP_FILE" >&2
  exit 1
fi
if [ ! -s "$BACKUP_FILE" ]; then
  echo "error: backup file is empty: $BACKUP_FILE" >&2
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
  if [ -z "$TARGET_DATABASE_URL" ]; then
    echo "error: local mode requires --target-url or TARGET_DATABASE_URL" >&2
    exit 1
  fi
  TARGET_DATABASE_URL="$(sanitize_pg_url "$TARGET_DATABASE_URL")"
  if ! command -v pg_restore >/dev/null 2>&1; then
    echo "error: pg_restore not found in PATH" >&2
    exit 1
  fi
  if [ "$SKIP_VERIFY" -eq 0 ] && ! command -v psql >/dev/null 2>&1; then
    echo "error: psql not found in PATH (needed for verification; pass --skip-verify)" >&2
    exit 1
  fi
else
  if ! command -v docker >/dev/null 2>&1; then
    echo "error: docker not found in PATH" >&2
    exit 1
  fi
  if [ -z "$DOCKER_DATABASE" ]; then
    echo "error: --docker mode requires --database NAME" >&2
    exit 1
  fi
  if ! [[ "$DOCKER_DATABASE" =~ ^[A-Za-z0-9_]+$ ]]; then
    echo "error: database name may only contain letters, digits, and underscore" >&2
    exit 1
  fi
fi

if [ "$SKIP_CHECKSUM" -eq 0 ] && [ -f "${BACKUP_FILE}.sha256" ]; then
  echo "Verifying SHA-256 checksum..."
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$(dirname "$BACKUP_FILE")" && sha256sum -c "$(basename "${BACKUP_FILE}.sha256")")
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$(dirname "$BACKUP_FILE")" && shasum -a 256 -c "$(basename "${BACKUP_FILE}.sha256")")
  else
    echo "warning: no sha256sum/shasum available; skipping checksum verification" >&2
  fi
else
  echo "Checksum verification skipped (no .sha256 file or --skip-checksum)."
fi

if [ "$MODE" = "docker" ]; then
  # shellcheck disable=SC2086
  if ! docker compose -f $COMPOSE_FILES exec -T postgres \
    pg_restore --list < "$BACKUP_FILE" > /dev/null 2>&1; then
    echo "error: backup archive failed pg_restore --list validation" >&2
    exit 2
  fi
else
  if ! pg_restore --list "$BACKUP_FILE" > /dev/null 2>&1; then
    echo "error: backup archive failed pg_restore --list validation" >&2
    exit 2
  fi
fi

started_at="$(date +%s)"
echo "Starting PostgreSQL restore (${MODE} mode) from $(basename "$BACKUP_FILE")"

restore_args=(--no-owner --no-privileges --exit-on-error)
if [ "$CLEAN" -eq 1 ]; then
  restore_args+=(--clean --if-exists)
fi

set +e
if [ "$MODE" = "docker" ]; then
  # shellcheck disable=SC2086
  docker compose -f $COMPOSE_FILES exec -T postgres \
    pg_restore -U "${POSTGRES_USER:-postgres}" -d "$DOCKER_DATABASE" \
    "${restore_args[@]}" < "$BACKUP_FILE"
  status=$?
else
  pg_restore --dbname="$TARGET_DATABASE_URL" "${restore_args[@]}" "$BACKUP_FILE"
  status=$?
fi
set -e

if [ "$status" -ne 0 ]; then
  echo "error: pg_restore failed with exit code ${status}" >&2
  exit 2
fi

if [ "$SKIP_VERIFY" -eq 0 ]; then
  verify_sql="SELECT 'migrations=' || (SELECT count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL) || ' users=' || (SELECT count(*) FROM \"User\") || ' departments=' || (SELECT count(*) FROM \"Department\") || ' labs=' || (SELECT count(*) FROM \"Lab\") || ' problems=' || (SELECT count(*) FROM \"Problem\") || ' assignments=' || (SELECT count(*) FROM \"Assignment\") || ' submissions=' || (SELECT count(*) FROM \"Submission\");"
  if [ "$MODE" = "docker" ]; then
    # shellcheck disable=SC2086
    counts="$(docker compose -f $COMPOSE_FILES exec -T postgres \
      psql -U "${POSTGRES_USER:-postgres}" -d "$DOCKER_DATABASE" -Atc "$verify_sql")"
  else
    counts="$(psql "$TARGET_DATABASE_URL" -Atc "$verify_sql")"
  fi
  echo "Restore verification: ${counts}"
fi

elapsed="$(( $(date +%s) - started_at ))"
echo "Restore complete in ${elapsed}s."
