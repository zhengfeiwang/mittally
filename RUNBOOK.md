# Mittally Operations Runbook

Production deployment, updates, managed backups & PITR, password recovery, and data migration for Mittally on **Azure Container Apps + Azure Database for PostgreSQL Flexible Server**.

## Architecture

```text
Browser --HTTPS (managed TLS)--> Azure Container Apps (Node, adapter-node)
                                          |
                                     pg.Pool (TLS)
                                          |
                         Azure Database for PostgreSQL Flexible Server
                         (automated daily backups + Point-in-Time Restore)
```

- **Zero VM / OS / disk management:** Azure Container Apps runs the stateless Docker image (`Dockerfile`) with automatic HTTPS/TLS and custom domain support.
- **Managed PostgreSQL:** Setting `DATABASE_URL=postgresql://...` switches Mittally automatically to PostgreSQL (`migrations/pg/`), with automatic SSL for `*.postgres.database.azure.com`.
- **Auth:** Single-user owner password hashed with `argon2id` in `app_settings`. Production (`NODE_ENV=production`) fails closed — no page or `/api/*` endpoint (except `/login`, `/api/auth/login`, `/api/auth/logout`, `/api/health`) is accessible until a password is set and you sign in.
- **Local dev parity:** Without `DATABASE_URL`, local dev uses SQLite (`pnpm dev` / `pnpm dev:personal`) with zero Docker setup; or run `docker compose up --build` to test against local PostgreSQL 16.

---

## 1. Initial Azure Provisioning

### 1.1 Azure Database for PostgreSQL Flexible Server

1. Create an **Azure Database for PostgreSQL Flexible Server** (Burstable `Standard_B1ms`, PostgreSQL 16, 32 GiB storage).
2. Create database `mittally` and a dedicated app role.
3. Configure **Backup retention** (e.g., 14–35 days) — Azure manages daily snapshots and Point-in-Time Restore (PITR) automatically.
4. Require TLS (`require_secure_transport = ON`, default on Azure).
5. Note your connection string:
   ```text
   postgresql://<user>:<password>@<server>.postgres.database.azure.com:5432/mittally?sslmode=require
   ```

### 1.2 Container Image & Azure Container Apps

1. Create an **Azure Container Registry (ACR)** (Basic tier) and build/push the image:
   ```bash
   az acr build --registry <your-acr> --image mittally:latest .
   ```
2. Create an **Azure Container App** pointing to `<your-acr>.azurecr.io/mittally:latest`:
   - **Ingress:** External, Target port `3000`, HTTPS only.
   - **Scale:** Min replicas `1` (avoids cold start for personal daily use; or `0` to minimize cost), Max replicas `1`.
   - **Secrets:** Store `database-url` as a Container App secret.
   - **Environment variables:**
     ```text
     NODE_ENV=production
     HOST=0.0.0.0
     PORT=3000
     ORIGIN=https://<your-domain-or-aca-fqdn>
     DATABASE_URL=secretref:database-url
     AUTH_REQUIRED=true
     SECURE_COOKIES=true
     ```
   - **Health probe:** HTTP GET `/api/health` on port `3000`.
3. Attach your custom domain in Azure Container Apps → Custom domains (managed free TLS certificate).

### 1.3 Set the Initial Owner Password

Run `reset-password` once via Azure Container Apps Console (or locally against `DATABASE_URL`):

```bash
DATABASE_URL="postgresql://..." pnpm reset-password
```

Verify liveness:

```bash
curl -fsS https://<your-domain>/api/health
# Expected: {"ok":true}
```

---

## 2. Migrating Local Data (`data/personal.sqlite`) to Azure PostgreSQL

1. In your local app (`pnpm dev:personal`), open **Settings → Backup & Restore** and click **Download full backup (JSON)**.
2. Sign in to your deployed Azure Mittally instance, open **Settings → Backup & Restore**, upload the JSON file, type `RESTORE`, and click **Validate & restore backup**.
3. Verify account balances and report totals match your local instance verbatim.

---

## 3. Routine Updates

```bash
az acr build --registry <your-acr> --image mittally:$(git rev-parse --short HEAD) .
az containerapp update \
  --name mittally \
  --resource-group <your-rg> \
  --image <your-acr>.azurecr.io/mittally:$(git rev-parse --short HEAD)
```

PostgreSQL migrations in `migrations/pg/` run automatically on container startup before traffic is routed.

---

## 4. Backups & Point-in-Time Restore (PITR)

- **Managed PITR (primary):** Azure Database for PostgreSQL takes automatic snapshots and continuous WAL backups. To run a restore drill, restore to a new temporary Flexible Server in Azure Portal, point a staging revision or local `DATABASE_URL` at it, and verify account/report totals.
- **Portable JSON export (secondary):** Download a versioned v2 JSON export anytime from **Settings → Backup & Restore** for offline archival or cross-engine portability.

---

## 5. Password Reset (Recovery)

If you forget your owner password, run `pnpm reset-password` with `DATABASE_URL` set (via Azure Container Apps Console or from a trusted machine with temporary firewall access to Postgres):

```bash
DATABASE_URL="postgresql://..." pnpm reset-password
```

This hashes the new password with `argon2id` and immediately revokes all active sessions.

---

## 6. Local Verification & Benchmarks

- **Unit tests:** `pnpm test`
- **E2E tests:** `pnpm test:e2e`
- **50k-row benchmark (target p95 < 300 ms):** `pnpm benchmark`
- **Local Docker Compose (Postgres 16 + App):** `docker compose up --build`
