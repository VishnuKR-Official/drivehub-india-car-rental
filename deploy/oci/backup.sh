#!/usr/bin/env bash
set -euo pipefail

# DriveHub Automated SQLite + Uploads Backup Script (for cron / systemd timer)
# Uses SQLite WAL checkpoint + VACUUM INTO via `npm run db:backup`, plus tar.gz of uploads/.
# Optional off-instance upload to OCI Object Storage if OCI_BACKUP_BUCKET is set.

APP_DIR="/opt/drivehub/app"
DATA_DIR="/var/lib/drivehub"
ENV_FILE="/etc/drivehub/drivehub.env"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

DB_PATH="${DRIVEHUB_SQLITE_PATH:-$DATA_DIR/drivehub.sqlite}"
BACKUP_DIR="$(dirname "$DB_PATH")/backups"
UPLOADS_DIR="$(dirname "$DB_PATH")/uploads"
STAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"

mkdir -p "$BACKUP_DIR"

# 1. Consistent WAL-checkpointed SQLite snapshot
sudo -u drivehub env DRIVEHUB_SQLITE_PATH="$DB_PATH" /usr/bin/npm --prefix "$APP_DIR" run db:backup

# 2. Archive encrypted/validated uploads directory
UPLOADS_ARCHIVE="$BACKUP_DIR/drivehub-uploads-$STAMP.tar.gz"
if [[ -d "$UPLOADS_DIR" ]]; then
  tar -czf "$UPLOADS_ARCHIVE" -C "$(dirname "$UPLOADS_DIR")" "$(basename "$UPLOADS_DIR")"
  chown drivehub:drivehub "$UPLOADS_ARCHIVE"
  chmod 640 "$UPLOADS_ARCHIVE"
  echo "Created uploads archive: $UPLOADS_ARCHIVE"
fi

# 3. Optional off-instance upload to Oracle Cloud Object Storage (Always Free 20 GB Standard)
if [[ -n "${OCI_BACKUP_BUCKET:-}" ]] && command -v oci >/dev/null 2>&1; then
  LATEST_DB="$(ls -1t "$BACKUP_DIR"/drivehub-backup-*.sqlite | head -n 1 || true)"
  if [[ -n "$LATEST_DB" ]]; then
    oci os object put --bucket-name "$OCI_BACKUP_BUCKET" --file "$LATEST_DB" --name "db/$(basename "$LATEST_DB")" --force
  fi
  if [[ -f "$UPLOADS_ARCHIVE" ]]; then
    oci os object put --bucket-name "$OCI_BACKUP_BUCKET" --file "$UPLOADS_ARCHIVE" --name "uploads/$(basename "$UPLOADS_ARCHIVE")" --force
  fi
fi

# 4. Prune local backups older than RETENTION_DAYS
find "$BACKUP_DIR" -type f \( -name 'drivehub-backup-*.sqlite' -o -name 'drivehub-uploads-*.tar.gz' \) -mtime +"$RETENTION_DAYS" -delete
