# Mittally Operations Runbook

Production deployment, update, backup, restore drill, and recovery procedures for Mittally running on a single Ubuntu LTS VM (Azure B2s or equivalent).

## Architecture

```text
Browser --HTTPS--> Caddy (auto Let's Encrypt) --> Node (systemd, 127.0.0.1:3000)
                                                       |
                                              SQLite WAL on /mnt/data/mittally/prod.sqlite
                                                       |
                                      nightly systemd timer -> scripts/backup.ts -> Azure Blob
```

- **Database path:** Always on an attached persistent data disk (`/mnt/data/mittally/prod.sqlite`), never on ephemeral OS temp storage and never inside the webroot.
- **Auth:** Single-user owner password hashed with `argon2id` in SQLite `app_settings`. Production (`NODE_ENV=production`) fails closed — no page or `/api/*` endpoint (except `/login`, `/api/auth/login`, `/api/auth/logout`, `/api/health`) is accessible until a password is set and you sign in.
- **Logging:** journald logs process lifecycle only; transaction payloads and credentials are never logged.

---

## 1. Initial VM Provisioning (Ubuntu LTS)

1. Provision an Ubuntu LTS VM (e.g. Azure B2s) with SSH key-only login and firewall open **only** on ports `22`, `80`, and `443`.
2. Attach and mount a persistent data disk at `/mnt/data`, then create the service user and directories:
   ```bash
   sudo useradd --system --create-home --shell /usr/sbin/nologin mittally
   sudo mkdir -p /opt/mittally /mnt/data/mittally/backups /etc/mittally
   sudo chown -R mittally:mittally /opt/mittally /mnt/data/mittally
   ```
3. Install Node.js LTS (22.x / 24.x+), pnpm, and Caddy.
4. Clone the repository into `/opt/mittally`, install dependencies, and build:
   ```bash
   sudo -u mittally git clone <your-repo-url> /opt/mittally
   cd /opt/mittally
   sudo -u mittally pnpm install --frozen-lockfile
   sudo -u mittally pnpm build
   ```
5. Create `/etc/mittally/mittally.env` (readable only by `root` and `mittally`):
   ```bash
   sudo install -m 640 -o root -g mittally /dev/null /etc/mittally/mittally.env
   ```
   Populate with:
   ```dotenv
   HOST=127.0.0.1
   PORT=3000
   ORIGIN=https://finance.example.com
   DATABASE_PATH=/mnt/data/mittally/prod.sqlite
   MIGRATIONS_DIR=/opt/mittally/migrations
   BACKUP_DIR=/mnt/data/mittally/backups
   AUTH_REQUIRED=true
   SECURE_COOKIES=true
   AZURE_BACKUP_SAS_URL=https://<account>.blob.core.windows.net/mittally-backups?<sas>
   ```
6. Set the initial owner password (interactive prompt, never echoed in shell history):
   ```bash
   cd /opt/mittally
   sudo -u mittally env $(sudo cat /etc/mittally/mittally.env | xargs) pnpm reset-password
   ```
7. Install systemd units and Caddyfile:
   ```bash
   sudo cp /opt/mittally/deploy/mittally.service /etc/systemd/system/
   sudo cp /opt/mittally/deploy/mittally-backup.service /etc/systemd/system/
   sudo cp /opt/mittally/deploy/mittally-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now mittally.service mittally-backup.timer

   # Edit domain in Caddyfile, then reload Caddy
   sudo cp /opt/mittally/deploy/Caddyfile /etc/caddy/Caddyfile
   sudo sed -i 's/finance.example.com/<your-domain>/g' /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```
8. Verify liveness:
   ```bash
   curl -fsS https://<your-domain>/api/health
   # Expected: {"ok":true}
   ```

---

## 2. Routine Updates

Always take a consistent backup before updating:

```bash
cd /opt/mittally
sudo systemctl start mittally-backup.service
sudo -u mittally git pull --ff-only
sudo -u mittally pnpm install --frozen-lockfile
sudo -u mittally pnpm build
sudo systemctl restart mittally.service
sudo systemctl status mittally.service --no-pager
curl -fsS https://<your-domain>/api/health
```

SQLite migrations in `migrations/` run automatically on service startup.

---

## 3. Backups & Off-VM Storage

- **Schedule:** `mittally-backup.timer` runs `scripts/backup.ts` nightly at 03:15 (+ up to 10 min jitter).
- **Mechanism:** Uses SQLite's online `db.backup()` API (safe while serving live WAL writes), compresses with `gzip -9`, prunes local snapshots to **14 daily + 8 weekly**, and uploads to Azure Blob Storage when `AZURE_BACKUP_SAS_URL` is configured.
- **Manual backup:**
  ```bash
  sudo systemctl start mittally-backup.service
  sudo journalctl -u mittally-backup.service -n 20 --no-pager
  ```
- **JSON export:** You can also download a full human-readable versioned JSON backup anytime from **Settings → Backup & Restore**.

---

## 4. Restore Drill (Repeatable Verification)

Run the scripted restore drill against the latest local `.sqlite.gz` (or pass a specific snapshot downloaded from Azure Blob):

```bash
cd /opt/mittally
sudo -u mittally BACKUP_DIR=/mnt/data/mittally/backups pnpm restore-drill
# Or against a specific file downloaded from Azure Blob:
sudo -u mittally pnpm restore-drill /tmp/mittally-2026-10-01-031500Z.sqlite.gz
```

The drill extracts the snapshot into a fresh scratch directory, verifies `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = empty`, runs migrations, exports v2 JSON, and prints account/transaction/balance totals without touching production.

### Full Disaster Recovery (New VM)

1. Provision a new VM and follow §1 steps 1–5.
2. Download the latest `mittally-*.sqlite.gz` from Azure Blob and decompress it to `/mnt/data/mittally/prod.sqlite`:
   ```bash
   gunzip -c mittally-YYYY-MM-DD-HHMMSSZ.sqlite.gz | sudo -u mittally tee /mnt/data/mittally/prod.sqlite > /dev/null
   ```
3. Start `mittally.service` and verify totals against your restore drill output.

---

## 5. Password Reset (SSH Recovery)

If you forget your owner password, SSH into the VM and run:

```bash
cd /opt/mittally
sudo -u mittally DATABASE_PATH=/mnt/data/mittally/prod.sqlite pnpm reset-password
```

This hashes the new password with `argon2id` and immediately revokes all existing sessions.

---

## 6. HTTPS Certificate Renewal

Caddy manages Let's Encrypt certificates automatically. To inspect certificate status or logs:

```bash
sudo journalctl -u caddy -n 50 --no-pager
```

---

## 7. Performance Verification

To verify query latency at target scale (50,000 transactions, 200 tags, 20 accounts; p95 < 300 ms):

```bash
cd /opt/mittally
pnpm benchmark
```
