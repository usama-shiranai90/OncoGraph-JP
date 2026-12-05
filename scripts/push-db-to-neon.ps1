# Copies the local OncoGraph database (Docker container) into a hosted Postgres such as Neon.
# Usage:  .\scripts\push-db-to-neon.ps1
#   It asks for the connection string. Use Neon's DIRECT string (host without "-pooler").
#   Existing OncoGraph tables in the target are replaced.
param(
  [string]$Url = $env:NEON_DATABASE_URL,
  [string]$Container = "oncograph-jp-db-1"
)
$ErrorActionPreference = "Stop"

if (-not $Url) {
  $Url = Read-Host "Paste the Neon connection string (direct, not -pooler)"
}
if ($Url -notmatch "^postgres(ql)?://") { throw "That does not look like a postgres:// connection string." }

if (-not (docker ps --filter "name=^$Container$" --format "{{.Names}}")) {
  throw "Local database container '$Container' is not running. Start it with: docker compose up -d --wait db"
}

Write-Host "1/3 Exporting local database..."
docker exec $Container pg_dump -U postgres -d oncology -Fc --no-owner --no-privileges -f /tmp/oncology.dump
if ($LASTEXITCODE) { throw "pg_dump failed" }

Write-Host "2/3 Restoring into the hosted database (takes a minute)..."
docker exec -e "PGURL=$Url" $Container sh -c 'pg_restore --no-owner --no-privileges --clean --if-exists --exit-on-error -d "$PGURL" /tmp/oncology.dump'
$restoreFailed = $LASTEXITCODE
docker exec $Container rm -f /tmp/oncology.dump | Out-Null
if ($restoreFailed) { throw "pg_restore failed (see the message above)" }

Write-Host "3/3 Checking..."
docker exec -e "PGURL=$Url" $Container sh -c 'psql "$PGURL" -Atc "select count(*) || '' import batches, active: '' || coalesce((select id::text from import_batches where active), ''NONE'') from import_batches"'
if ($LASTEXITCODE) { throw "Check query failed" }
Write-Host "Done. The hosted database now matches your local one."
