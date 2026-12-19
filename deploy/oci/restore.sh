#!/usr/bin/env bash
set -euo pipefail

# DriveHub Safe SQLite & Uploads Restore Script
# Usage: sudo /opt/drivehub/app/deploy/oci/restore.sh /var/lib/drivehub/backups/drivehub-backup-....sqlite [/var/lib/drivehub/backups/drivehub-uploads-....tar.gz]

DB_BACKUP="${1:-}"
UPLOADS_ARCHIVE="${2:-}"
DATA_DIR="/var/lib/drivehub"
DB_PATH="${DRIVEHUB_SQLITE_PATH:-$DATA_DIR/drivehub.sqlite}"

if [[ -z "$DB_BACKUP" || ! -f "$DB_BACKUP" ]]; then
  echo "Usage: $0 <path-to-drivehub-backup.sqlite> [path-to-uploads.tar.gz]" >&2
  exit 1
fi

echo "==> [1/5] Verifying backup SQLite integrity before stopping service..."
INTEGRITY="$(node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(process.argv[1], { readOnly: true }); console.log(db.prepare('PRAGMA integrity_check').get().integrity_check); db.close();" "$DB_BACKUP")"
if [[ "$INTEGRITY" != "ok" ]]; then
  echo "ERROR: Backup integrity check failed ($INTEGRITY). Aborting restore." >&2
  exit 1
fi

echo "==> [2/5] Stopping drivehub.service..."
systemctl stop drivehub.service

STAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
if [[ -f "$DB_PATH" ]]; then
  mv "$DB_PATH" "$DB_PATH.pre-restore-$STAMP"
fi
rm -f "$DB_PATH-wal" "$DB_PATH-shm"

echo "==> [3/5] Restoring SQLite database..."
cp "$DB_BACKUP" "$DB_PATH"
chown drivehub:drivehub "$DB_PATH"
chmod 640 "$DB_PATH"

if [[ -n "$UPLOADS_ARCHIVE" && -f "$UPLOADS_ARCHIVE" ]]; then
  echo "==> [4/5] Restoring uploads archive..."
  UPLOADS_DIR="$(dirname "$DB_PATH")/uploads"
  if [[ -d "$UPLOADS_DIR" ]]; then
    mv "$UPLOADS_DIR" "$UPLOADS_DIR.pre-restore-$STAMP"
  fi
  tar -xzf "$UPLOADS_ARCHIVE" -C "$(dirname "$UPLOADS_DIR")"
  chown -R drivehub:drivehub "$UPLOADS_DIR"
  chmod 750 "$UPLOADS_DIR"
else
  echo "==> [4/5] Skipping uploads restore (no archive provided)."
fi

echo "==> [5/5] Starting drivehub.service and verifying readiness..."
systemctl start drivehub.service
sleep 2
curl -fsS http://127.0.0.1:3000/api/ready
echo ""
echo "Restore complete."
