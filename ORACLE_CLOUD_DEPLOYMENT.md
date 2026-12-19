# DriveHub — Zero-Cost Oracle Cloud Infrastructure (OCI) Always Free Deployment Guide

This guide deploys DriveHub on **Oracle Cloud Infrastructure (OCI) Always Free** resources using the existing React 19 + Express 4 + Node.js 22+ + SQLite WAL architecture, with **zero recurring hosting cost** and **Manual UPI** (`PAYMENT_PROVIDER=manual_upi`) as the initial zero-fee payment mode.

---

## 1. OCI Always Free Resource Limits & Cost Protection

Per [Oracle Cloud Free Tier](https://www.oracle.com/cloud/free/):

- **Compute**:
  - **Preferred**: **Ampere ARM64 (`VM.Standard.A1.Flex`)** — Always Free includes up to **4 OCPUs and 24 GB RAM total** across A1 instances (e.g., 1 OCPU + 6 GB RAM or 2 OCPUs + 12 GB RAM for DriveHub).
  - **Capacity Fallback**: A1 Flex capacity is frequently exhausted in popular home regions (e.g., Mumbai/Hyderabad). If A1 Flex shows "Out of host capacity", use **AMD (`VM.Standard.E2.1.Micro`)** (2 Always Free VMs included, 1/8 OCPU, 1 GB RAM each — add a 2 GB swapfile for `vite build`, or build locally/CI if needed).
- **Block Storage**: **200 GB total** Always Free Block Volume + Boot Volume combined (use a 50 GB boot volume; plenty for OS + `/var/lib/drivehub`).
- **Object Storage (Off-Instance Backups)**: **20 GB Standard + 20 GB Archive** Always Free.
- **Outbound Data Transfer**: **10 TB/month** Always Free.
- **Preventing Unexpected Charges**:
  1. Stay strictly on **Always Free** shapes (`Always Free-eligible` badge). Do **not** provision Load Balancers beyond the 1 Always Free flexible LB (not needed here since Nginx runs on the VM), Managed Databases, or extra block volumes > 200 GB.
  2. Set a **Zero-Spend Budget Alert** in OCI Console: **Billing & Cost Management → Budgets → Create Budget** (`Amount = ₹1 / $0.01`, Alert at `100%` of forecast/actual).
  3. Do not upgrade to Pay-As-You-Go unless you intentionally want higher A1 capacity, and even then keep resources inside Always Free limits.
  4. Monitor usage under **Billing & Cost Management → Cost Analysis**.

---

## 2. ARM64 Compatibility Verification

- **Node.js 22+ (`node:sqlite`)**: Built-in `DatabaseSync` has official Linux `arm64` binaries.
- **Dependencies (`package.json`)**: `express`, `dotenv`, `lucide-react`, `react`, `react-dom`, `tsx`, `typescript`, `vite`, and `esbuild` all support `linux/arm64` (no native `node-gyp` C++ addons are required because `node:sqlite` is built into Node.js).

---

## 3. OCI VM & Firewall Setup

1. **Create VCN & Subnet** (or use OCI's "Create VCN with Internet Connectivity" wizard).
2. **VCN Security List Ingress Rules**:
   - `TCP 22` — **Restrict Source CIDR to your own static/current IP** (`<your-ip>/32`), never `0.0.0.0/0` in steady state.
   - `TCP 80` — `0.0.0.0/0` (Let's Encrypt ACME + HTTP→HTTPS redirect).
   - `TCP 443` — `0.0.0.0/0` (HTTPS traffic to Nginx).
   - **Do NOT open port `3000`** (Express binds to `127.0.0.1:3000` behind Nginx).
3. **Launch VM**:
   - Image: **Ubuntu 24.04 Minimal (aarch64)** for `VM.Standard.A1.Flex` (or x86_64 for `E2.1.Micro`).
   - Upload your SSH public key; disable password SSH login.
4. **OS Firewall (`ufw` on Ubuntu)**:
   ```bash
   sudo ufw default deny incoming
   sudo ufw default allow outgoing
   sudo ufw allow 22/tcp
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable
   ```
5. **SSH Hardening (`/etc/ssh/sshd_config`)**:
   Ensure `PasswordAuthentication no` and `PermitRootLogin no`, then `sudo systemctl reload ssh`.

---

## 4. VM Provisioning (Node 22+, Nginx, Certbot, Persistent Storage)

```bash
# 1. Install Node.js 22 LTS, git, nginx, certbot
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get update
sudo apt-get install -y nodejs nginx certbot python3-certbot-nginx git

node -v  # Confirm v22.5+ (required for node:sqlite)

# 2. Create unprivileged service user and persistent directories
sudo useradd --system --home /opt/drivehub --shell /usr/sbin/nologin drivehub
sudo mkdir -p /opt/drivehub /var/lib/drivehub/uploads /var/lib/drivehub/backups /etc/drivehub
sudo chown -R drivehub:drivehub /opt/drivehub /var/lib/drivehub
sudo chmod 750 /var/lib/drivehub /var/lib/drivehub/uploads /var/lib/drivehub/backups

# 3. Clone repository
sudo -u drivehub git clone https://github.com/VishnuKR-Official/drivehub-india-car-rental.git /opt/drivehub/app
```

---

## 5. Production Environment Variables (`/etc/drivehub/drivehub.env`)

Create `/etc/drivehub/drivehub.env` with `chmod 600` owned by `root:drivehub` (or `drivehub:drivehub` `600`). Generate fresh secrets on the VM (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`):

```ini
NODE_ENV=production
APP_ENV=production
HOST=127.0.0.1
PORT=3000
APP_URL=https://app.yourdomain.in
CORS_ALLOWED_ORIGINS=https://app.yourdomain.in
TRUST_PROXY=1
DRIVEHUB_SQLITE_PATH=/var/lib/drivehub/drivehub.sqlite

SESSION_SECRET=<generate-64-char-hex-on-vm>
DOCUMENT_ENCRYPTION_KEY=<generate-64-char-hex-on-vm>
SUPER_ADMIN_PASSCODE=<generate-24-char-random-token-on-vm>

PAYMENT_PROVIDER=manual_upi
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=

EMAIL_PROVIDER=resend
RESEND_API_KEY=
EMAIL_FROM=

SMS_PROVIDER_KEY=
PUSH_PROVIDER_KEY=
ERROR_WEBHOOK_URL=
```

> **Note:** Same-origin deployment behind Nginx means `VITE_API_BASE_URL` is left unset (empty).

---

## 6. Systemd, Nginx & HTTPS Setup

```bash
# 1. Build & migrate
sudo -u drivehub /usr/bin/npm --prefix /opt/drivehub/app install --include=dev
sudo -u drivehub /usr/bin/npm --prefix /opt/drivehub/app run build
sudo -u drivehub env DRIVEHUB_SQLITE_PATH=/var/lib/drivehub/drivehub.sqlite \
  /usr/bin/npm --prefix /opt/drivehub/app run db:migrate

# 2. Install systemd service
sudo cp /opt/drivehub/app/deploy/oci/drivehub.service /etc/systemd/system/drivehub.service
sudo systemctl daemon-reload
sudo systemctl enable --now drivehub.service

# 3. Configure Nginx & Let's Encrypt TLS
sudo cp /opt/drivehub/app/deploy/oci/nginx-drivehub.conf /etc/nginx/sites-available/drivehub
sudo sed -i 's/app.yourdomain.in/YOUR_ACTUAL_DOMAIN/g' /etc/nginx/sites-available/drivehub
sudo ln -sf /etc/nginx/sites-available/drivehub /etc/nginx/sites-enabled/drivehub
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

sudo certbot --nginx -d YOUR_ACTUAL_DOMAIN
sudo systemctl status certbot.timer  # Automatic certificate renewal
```

### Domain & DNS Records
Point an `A` record at your domain registrar to your OCI VM's **Reserved Public IP**:
- `Host`: `app` (or `@` for root domain)
- `Type`: `A`
- `Value`: `<OCI_RESERVED_PUBLIC_IP>`
- `TTL`: `300`

*(If using an OCI public IP without a domain initially, Let's Encrypt cannot issue a certificate for a bare IP; use a free subdomain or your own domain for HTTPS.)*

---

## 7. Automated Backups & Restoration

Schedule daily backups via root cron (`sudo crontab -e`):
```cron
0 2 * * * /opt/drivehub/app/deploy/oci/backup.sh >> /var/log/drivehub-backup.log 2>&1
```

To restore from backup:
```bash
sudo /opt/drivehub/app/deploy/oci/restore.sh \
  /var/lib/drivehub/backups/drivehub-backup-YYYY-MM-DDTHH-MM-SSZ.sqlite \
  /var/lib/drivehub/backups/drivehub-uploads-YYYY-MM-DDTHH-MM-SSZ.tar.gz
```

---

## 8. Marketplace Payment & Dealer Settlement Compliance Note

- **Central UPI Collection**: When `PAYMENT_PROVIDER=manual_upi`, funds are received into the platform's configured UPI merchant/bank account and then settled to dealers via `settlements` (`reference_utr`).
- **Regulatory Consideration (India)**: Collecting customer funds centrally for third-party dealers and remitting net earnings can fall under RBI Payment Aggregator / Escrow / marketplace nodal-account rules as transaction volume grows. For a pilot, keep clear dealer agreements, immutable `ledger_entries` + GST invoices, and manual UTR-tracked settlements; before scaling, transition to **Razorpay Route** (or a licensed Payment Aggregator split-settlement arrangement) rather than automating unapproved payouts.
