[CmdletBinding()]
param(
    [string]$RepositoryRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
    [switch]$SchemaCompatibilityOnly,
    [switch]$RuntimePrivilegeOnly
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$bootstrapSource = Get-Content -LiteralPath (Join-Path $RepositoryRoot 'build/Monergy.DatabaseMigrator/LocalUatBootstrap.cs') -Raw
$expectedProvenanceGrant = 'GRANT INSERT ON am.access_request_events,am.access_request_permission_grants TO {runtime};'
if (-not $bootstrapSource.Contains($expectedProvenanceGrant)) {
    throw 'LOCAL-UAT does not grant the AM runtime INSERT on immutable access-request provenance.'
}
if ($bootstrapSource -match 'GRANT\s+(?:[^;]*(?:UPDATE|DELETE|TRUNCATE)[^;]*)\s+ON\s+[^;]*access_request_permission_grants') {
    throw 'LOCAL-UAT grants a prohibited mutation privilege on immutable access-request provenance.'
}
foreach ($privilege in @('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')) {
    if (-not $bootstrapSource.Contains("has_table_privilege(current_user,'am.access_request_permission_grants','$privilege')")) {
        throw "LOCAL-UAT does not verify the AM runtime $privilege privilege on access-request provenance."
    }
}
$embeddedAccessRequestSource = Get-Content -LiteralPath (Join-Path $RepositoryRoot 'build/uat/dependencies/source/src/Monergy.AccessManagement/AccessRequests.cs') -Raw
$runtimeWritePattern = '(?im)\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+am\.(?<table>[a-z0-9_]+)'
$flowWriteTables = @([regex]::Matches($embeddedAccessRequestSource, $runtimeWritePattern) |
    ForEach-Object { $_.Groups['table'].Value } | Sort-Object -Unique)
$probeWriteTables = @([regex]::Matches($bootstrapSource, $runtimeWritePattern) |
    ForEach-Object { $_.Groups['table'].Value } | Sort-Object -Unique)
$unprobedFlowTables = @($flowWriteTables | Where-Object { $_ -notin $probeWriteTables })
if ($unprobedFlowTables.Count -ne 0) {
    throw "LOCAL-UAT does not exercise runtime writes used by the embedded AM access-request flow: $($unprobedFlowTables -join ', ')."
}
if (-not $embeddedAccessRequestSource.Contains('INSERT INTO am.access_request_permission_grants (') -or
    -not $bootstrapSource.Contains('LOCAL_AM_RUNTIME_PROVENANCE_INSERT_FAILED') -or
    -not $bootstrapSource.Contains('await transaction.RollbackAsync()')) {
    throw 'LOCAL-UAT does not exercise the embedded AM fulfillment provenance write through its deployed runtime role.'
}
Write-Output "LOCAL-UAT AM runtime provenance privilege contract passed: SELECT/INSERT allowed; UPDATE/DELETE/TRUNCATE denied; $($flowWriteTables.Count) flow tables covered by the transactional probe."

# Local runtime FK verification must be independent of any retained default access
# pack, with all synthetic rows rolled back after checking the write privileges.
foreach ($reference in @(
    'INSERT INTO am.roles (role_id,code,label)',
    'INSERT INTO am.permissions (permission_id,code,label)',
    'INSERT INTO am.permission_capabilities (permission_id,capability_id,scope)',
    'VALUES (@actor,@email,''Active'',@role);',
    'VALUES (@actor,@permission,clock_timestamp(),''A900'',@request);',
    'VALUES (@request,@actor,@permission,@permissionCode,@capability,@scope);',
    'LOCAL_AM_RUNTIME_PROVENANCE_INSERT_FAILED',
    'await transaction.RollbackAsync()'
)) {
    if (-not $bootstrapSource.Contains($reference)) {
        throw "LOCAL-UAT runtime probe no longer exercises an isolated, rollback-only FK fixture: $reference"
    }
}
foreach ($stale in @(
    'SELECT role_id FROM am.roles ORDER BY role_id LIMIT 1;',
    'JOIN am.permission_capabilities pc ON pc.permission_id=p.permission_id',
    "VALUES (@actor,@email,'Active','default-role-financial-advisor');",
    "VALUES (@actor,'default-permission-profile-read',clock_timestamp(),'A900',@request);"
)) {
    if ($bootstrapSource.Contains($stale)) {
        throw 'LOCAL-UAT runtime probe unexpectedly depends on retained access-pack identities.'
    }
}
if (-not $bootstrapSource.Contains('invalid.Message.StartsWith("LOCAL_AM_RUNTIME_", StringComparison.Ordinal)')) {
    throw 'LOCAL-UAT diagnostic errors must expose allowlisted runtime-probe codes.'
}
Write-Output 'LOCAL-UAT isolated rollback-only AM runtime privilege probe contract passed.'

# A new C&I owner-link receipt requires an additive migration and only INSERT
# for the scoped runtime; never grant mutation of the receipt or direct policy access.
$ownerLinkMigration = Join-Path $RepositoryRoot 'services/customer-identity/migrations/0018_existing_customer_owner_links.sql'
if (-not (Test-Path -LiteralPath $ownerLinkMigration -PathType Leaf)) {
    throw 'Existing Customer link migration is missing.'
}
$ownerLinkSql = Get-Content -LiteralPath $ownerLinkMigration -Raw
if (-not $ownerLinkSql.Contains('customer_identity.customer_owner_link_receipts') -or
    -not $ownerLinkSql.Contains('actor_id text NOT NULL UNIQUE REFERENCES customer_identity.tenant_principals(actor_id)') -or
    -not $bootstrapSource.Contains('GRANT INSERT ON customer_identity.customer_owner_link_receipts TO {runtime};')) {
    throw 'C&I owner link and bounded runtime INSERT privilege are not aligned.'
}
if ($bootstrapSource -match 'GRANT\s+(?:[^;]*(?:UPDATE|DELETE|TRUNCATE)[^;]*)\s+ON\s+[^;]*customer_owner_link_receipts') {
    throw 'C&I owner link receipt grants a prohibited mutation privilege.'
}
Write-Output 'C&I existing Customer owner-link migration and scoped append-only receipt contract passed.'

# The shared chiseled LOCAL runtime intentionally has no package manager or
# shell. PostgreSQL-backed services still require Npgsql's native GSSAPI load
# path, so the image must carry only the pinned Noble dependency closure copied
# from the already-pinned SDK build stage.
$runtimeContainer = Get-Content -LiteralPath (Join-Path $RepositoryRoot 'build/uat/Runtime.Containerfile') -Raw
foreach ($library in @(
    'libgssapi_krb5.so.2*',
    'libkrb5.so.3*',
    'libk5crypto.so.3*',
    'libcom_err.so.2*',
    'libkrb5support.so.0*',
    'libkeyutils.so.1*'
)) {
    $copy = "COPY --from=build /usr/lib/x86_64-linux-gnu/$library /usr/lib/x86_64-linux-gnu/"
    if (-not $runtimeContainer.Contains($copy)) {
        throw "LOCAL-UAT chiseled runtime is missing the pinned PostgreSQL authentication dependency: $library"
    }
}
$finalStage = $runtimeContainer.Substring($runtimeContainer.LastIndexOf(
    'FROM mcr.microsoft.com/dotnet/aspnet:10.0.13-noble-chiseled',
    [StringComparison]::Ordinal))
if ($finalStage -match '(?im)^\s*RUN\s+(?:apt|apt-get|apk)\b') {
    throw 'LOCAL-UAT final runtime must remain package-manager-free and shell-free.'
}
Write-Output 'LOCAL-UAT chiseled PostgreSQL authentication dependency contract passed.'

$expectedSessionGrant = 'GRANT INSERT(session_hash,actor_id,subject_version,device_class,client_family),UPDATE(revoked) ON customer_identity.trusted_sessions TO {runtime};'
if (-not $bootstrapSource.Contains($expectedSessionGrant)) {
    throw 'LOCAL-UAT does not grant the Customer & Identity runtime the bounded session client-evidence INSERT columns.'
}
if ($bootstrapSource -match 'GRANT\s+[^;]*UPDATE\([^)]*(?:device_class|client_family)') {
    throw 'LOCAL-UAT grants a prohibited update privilege on immutable session client evidence.'
}
$sessionSource = Get-Content -LiteralPath (Join-Path $RepositoryRoot 'services/customer-identity/Infrastructure/PostgresTenantSessions.cs') -Raw
foreach ($column in @('device_class', 'client_family')) {
    if (-not $sessionSource.Contains("has_column_privilege(current_user,'customer_identity.trusted_sessions','$column','INSERT')") -or
        -not $sessionSource.Contains("NOT has_column_privilege(current_user,'customer_identity.trusted_sessions','$column','UPDATE')")) {
        throw "Customer & Identity readiness does not enforce the exact INSERT-only $column privilege."
    }
}
Write-Output 'LOCAL-UAT trusted-session client evidence contract passed: bounded columns are insertable and immutable.'

if ($RuntimePrivilegeOnly) { exit 0 }

$migrationRoot = Join-Path $RepositoryRoot 'build/uat/dependencies/source/tools/Monergy.AccessManagement.Migrations/migrations'
$migrationVersions = @(Get-ChildItem -LiteralPath $migrationRoot -File -Filter '*.sql' |
    ForEach-Object {
        if ($_.Name -notmatch '^(?<version>\d{4})_.+\.sql$') {
            throw "Embedded Access Management migration has a non-canonical name: $($_.Name)"
        }
        [int]$Matches.version
    } | Sort-Object)
if ($migrationVersions.Count -eq 0) { throw 'Embedded Access Management migration inventory is empty.' }

$expectedInventory = @(1..$migrationVersions[-1])
if (($migrationVersions -join ',') -cne ($expectedInventory -join ',')) {
    throw "Embedded Access Management migrations are not contiguous: $($migrationVersions -join ', ')."
}

$onboardingSource = Get-Content -LiteralPath (Join-Path $RepositoryRoot 'build/Monergy.DatabaseMigrator/LocalUatOnboarding.cs') -Raw
$expectationMatches = [regex]::Matches($onboardingSource, 'ExpectedAccessManagementSchemaVersion\s*=\s*(?<version>\d+)\s*;')
if ($expectationMatches.Count -ne 1) {
    throw "Expected exactly one LOCAL-UAT Access Management schema compatibility constant; found $($expectationMatches.Count)."
}

$applicationExpectation = [int]$expectationMatches[0].Groups['version'].Value
$embeddedSchemaVersion = $migrationVersions[-1]
if ($applicationExpectation -ne $embeddedSchemaVersion) {
    throw "LOCAL-UAT expects Access Management schema $applicationExpectation, but the pinned embedded migration inventory ends at $embeddedSchemaVersion."
}
Write-Output "LOCAL-UAT Access Management schema compatibility passed: $applicationExpectation."

if ($SchemaCompatibilityOnly) { exit 0 }

& (Join-Path $RepositoryRoot 'build/verify-bootstrap.ps1') -RepositoryRoot $RepositoryRoot -SelfTest
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& (Join-Path $RepositoryRoot 'build/verify-bootstrap.ps1') -RepositoryRoot $RepositoryRoot
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Output 'Bootstrap tests passed.'
