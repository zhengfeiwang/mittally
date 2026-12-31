# Mittally Operations Runbook

> **Status: Offline.** The Azure deployment (`rg-mittally` in `eastasia`) was torn down on 2026-12-31 to avoid ongoing hosting fees while the app is polished locally. Use the steps below to re-provision when ready.

Production deployment, updates, Litestream backups, password recovery, and data migration for Mittally on **Always-On Azure Container Apps + SQLite + Litestream (Azure Blob Storage)**.

## Architecture

```text
Browser --HTTPS (managed TLS)--> Azure Container Apps (0.25 vCPU / 0.5 GiB, min=1 max=1)
                                          |
                                  Litestream v0.5
                                 /               \
                    Local SQLite (WAL)       Azure Blob Storage
                    (/data/mittally.sqlite)  (continuous 1s WAL sync + snapshots)
```

- **Zero cold starts, low cost:** `minReplicas: 1`, `maxReplicas: 1`, `0.25 vCPU / 0.5 GiB` keeps the app warm 24/7 with in-process SQLite (no managed Postgres cost, no ACR cost when pulling from `ghcr.io`).
- **Continuous off-container durability:** On boot, [`deploy/docker-entrypoint.sh`](deploy/docker-entrypoint.sh) restores `/data/mittally.sqlite` from Azure Blob Storage via Litestream (`-if-replica-exists`), then runs Node under `litestream replicate` (1s WAL sync). On `SIGTERM`, Node closes SQLite cleanly and Litestream flushes final WAL frames before exit.
- **Auth:** Single-user owner password hashed with `argon2id` in `app_settings`. Production (`NODE_ENV=production`) fails closed until a password is set and you sign in.
- **Local dev parity:** Locally, `pnpm dev` / `pnpm dev:personal` uses SQLite directly with no Litestream or Docker required. (Optional PostgreSQL mode via `DATABASE_URL` also remains supported.)

---

## 1. Initial Azure Provisioning

### 1.1 Azure Storage Account (Blob container for Litestream)

```bash
RG="rg-mittally"
LOC="eastasia"
STG="stmittallydata" # must be globally unique, lowercase alphanumeric

az group create --name "$RG" --location "$LOC"

az storage account create \
  --name "$STG" \
  --resource-group "$RG" \
  --location "$LOC" \
  --sku Standard_LRS \
  --kind StorageV2 \
  --min-tls-version TLS1_2 \
  --allow-blob-public-access false

# Enable blob versioning + soft delete for extra Point-in-Time protection
az storage account blob-service-properties update \
  --account-name "$STG" \
  --resource-group "$RG" \
  --enable-versioning true \
  --enable-delete-retention true \
  --delete-retention-days 14

az storage container create \
  --name mittally \
  --account-name "$STG" \
  --auth-mode login
```

### 1.2 Container Image (`ghcr.io`)

Pushing to `main` automatically builds and pushes `ghcr.io/<github-user>/mittally:latest` via [`.github/workflows/publish.yml`](.github/workflows/publish.yml) (no Azure Container Registry needed).

- If the GitHub package is **private**, create a GitHub PAT with `read:packages` and configure it as the Container App registry credential.
- If the package is **public** (contains no secrets or user data), no registry credential is needed.

### 1.3 Always-On Azure Container App (with Managed Identity)

```bash
ENV_NAME="cae-mittally"
APP_NAME="mittally"
IMAGE="ghcr.io/<github-user>/mittally:latest"
REPLICA_URL="abs://${STG}@mittally/mittally.sqlite"

az containerapp env create \
  --name "$ENV_NAME" \
  --resource-group "$RG" \
  --location "$LOC"

az containerapp create \
  --name "$APP_NAME" \
  --resource-group "$RG" \
  --environment "$ENV_NAME" \
  --image "$IMAGE" \
  --ingress external \
  --target-port 3000 \
  --cpu 0.25 \
  --memory 0.5Gi \
  --min-replicas 1 \
  --max-replicas 1 \
  --system-assigned \
  --env-vars \
    NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/data/mittally.sqlite \
    LITESTREAM_REPLICA_URL="$REPLICA_URL" \
    AUTH_REQUIRED=true \
    SECURE_COOKIES=true
```

Grant the Container App's **System-Assigned Managed Identity** `Storage Blob Data Contributor` on the storage account (no storage keys to rotate!):

```bash
PRINCIPAL_ID=$(az containerapp show --name "$APP_NAME" --resource-group "$RG" --query identity.principalId -o tsv)
STORAGE_ID=$(az storage account show --name "$STG" --resource-group "$RG" --query id -o tsv)

az role assignment create \
  --assignee-object-id "$PRINCIPAL_ID" \
  --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" \
  --scope "$STORAGE_ID"
```

Set `ORIGIN` to your Container App FQDN (or custom domain) so SvelteKit CSRF origin checks match:

```bash
FQDN=$(az containerapp show --name "$APP_NAME" --resource-group "$RG" --query properties.configuration.ingress.fqdn -o tsv)

az containerapp update \
  --name "$APP_NAME" \
  --resource-group "$RG" \
  --set-env-vars "ORIGIN=https://${FQDN}"
```

_(Note: Azure RBAC propagation can take 1–2 minutes. Restart the revision once after assigning the role if the first boot ran before RBAC propagated.)_

### 1.4 Set the Initial Owner Password

Run `reset-password` inside the running Container App console (it writes to `/data/mittally.sqlite`, which Litestream immediately replicates to Azure Blob Storage):

```bash
az containerapp exec \
  --name "$APP_NAME" \
  --resource-group "$RG" \
  --command /bin/sh
```

Then at the container prompt:

```sh
node scripts/reset-password.ts
```

Verify liveness:

```bash
curl -fsS "https://${FQDN}/api/health"
# Expected: {"ok":true}
```

---

## 2. Migrating Existing Data (`data/personal.sqlite` or Old Postgres)

1. From your existing Mittally instance (local `pnpm dev:personal` or your old Azure Postgres deployment), open **Settings → Backup & Restore** and click **Download full backup (JSON)**.
2. Sign in to the new SQLite+Litestream ACA instance, open **Settings → Backup & Restore**, upload the JSON file, type `RESTORE`, and click **Validate & restore backup**.
3. Litestream automatically replicates the restored SQLite transaction to Azure Blob Storage within ~1 second.
4. Verify account balances and report totals match verbatim, then delete the old PostgreSQL Flexible Server and ACR to stop those charges.

---

## 3. Routine Updates

1. Push to `main` — GitHub Actions builds and pushes `ghcr.io/<github-user>/mittally:sha-<short>`.
2. Update the Container App image (avoid entering transactions during the ~15s revision swap):
   ```bash
   az containerapp update \
     --name mittally \
     --resource-group rg-mittally \
     --image ghcr.io/<github-user>/mittally:sha-$(git rev-parse --short HEAD)
   ```

SQLite migrations in `migrations/` run automatically on container startup.

---

## 4. Backups & Point-in-Time Restore

- **Litestream + Azure Blob Versioning (primary):** Litestream continuously replicates LTX/WAL segments to Azure Blob Storage. You can restore to any timestamp locally with `litestream restore -timestamp <ISO8601> -o restored.sqlite "$REPLICA_URL"`.
- **Portable JSON export (secondary):** Download a versioned v2 JSON export anytime from **Settings → Backup & Restore** for offline archival.

---

## 5. Password Reset (Recovery)

```bash
az containerapp exec \
  --name mittally \
  --resource-group rg-mittally \
  --command /bin/sh
# Then inside the container:
node scripts/reset-password.ts
```

This hashes the new password with `argon2id`, revokes all active sessions, and Litestream syncs the update to Blob Storage.

---

## 6. Local Verification & Benchmarks

- **Unit tests:** `pnpm test`
- **E2E tests:** `pnpm test:e2e`
- **50k-row benchmark (target p95 < 300 ms):** `pnpm benchmark`
- **Production build:** `pnpm build`
