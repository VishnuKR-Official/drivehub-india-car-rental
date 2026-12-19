#!/usr/bin/env bash
set -euo pipefail

# DriveHub Zero-Downtime-Style Deployment Script for Oracle Cloud VM
# Preserves /var/lib/drivehub (SQLite database, uploads, and backups).
# Run as root or with sudo: sudo /opt/drivehub/app/deploy/oci/deploy.sh

APP_DIR="/opt/drivehub/app"
DATA_DIR="/var/lib/drivehub"
ENV_FILE="/etc/drivehub/drivehub.env"
BRANCH="${1:-main}"

if [[ ! -d "$APP_DIR/.git" ]]; then
  echo "ERROR: $APP_DIR is not a git repository." >&2
  exit 1
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: $ENV_FILE not found. Configure production environment variables first." >&2
  exit 1
fi

echo "==> [1/6] Loading environment & verifying persistent data directory..."
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a
mkdir -p "$DATA_DIR" "$DATA_DIR/uploads" "$DATA_DIR/backups"
chown -R drivehub:drivehub "$DATA_DIR"
chmod 750 "$DATA_DIR" "$DATA_DIR/uploads" "$DATA_DIR/backups"

echo "==> [2/6] Taking pre-deploy SQLite backup (if database exists)..."
if [[ -f "${DRIVEHUB_SQLITE_PATH:-$DATA_DIR/drivehub.sqlite}" ]]; then
  sudo -u drivehub env DRIVEHUB_SQLITE_PATH="${DRIVEHUB_SQLITE_PATH:-$DATA_DIR/drivehub.sqlite}" \
    /usr/bin/npm --prefix "$APP_DIR" run db:backup
fi

echo "==> [3/6] Pulling branch '$BRANCH' from origin..."
sudo -u drivehub git -C "$APP_DIR" fetch origin "$BRANCH"
sudo -u drivehub git -C "$APP_DIR" checkout "$BRANCH"
sudo -u drivehub git -C "$APP_DIR" pull --ff-only origin "$BRANCH"

echo "==> [4/6] Installing dependencies & building client + server..."
sudo -u drivehub /usr/bin/npm --prefix "$APP_DIR" install --include=dev
sudo -u drivehub /usr/bin/npm --prefix "$APP_DIR" run build

echo "==> [5/6] Running idempotent SQLite migrations..."
sudo -u drivehub env DRIVEHUB_SQLITE_PATH="${DRIVEHUB_SQLITE_PATH:-$DATA_DIR/drivehub.sqlite}" \
  /usr/bin/npm --prefix "$APP_DIR" run db:migrate

echo "==> [6/6] Restarting drivehub.service and verifying health..."
systemctl restart drivehub.service
sleep 2
systemctl is-active --quiet drivehub.service

curl -fsS http://127.0.0.1:3000/api/health
echo ""
curl -fsS http://127.0.0.1:3000/api/ready
echo ""
echo "Deployment complete. Persistent data in $DATA_DIR was preserved."
