param([Parameter(Mandatory=$true)][string]$RuntimeImage)

# Disposable PostgreSQL and owner processes only. No retained profile is mounted.
$ErrorActionPreference = 'Stop'
$suffix = [Guid]::NewGuid().ToString('N').Substring(0,12)
$network = "monergy-grants-test-$suffix"
$postgres = "$network-pg"
$owner = "$network-owner"
$folder = Join-Path ([IO.Path]::GetTempPath()) $network
$createdNetwork = $false
$createdPostgres = $false
$createdOwner = $false
function Invoke-DockerChecked([string[]]$Arguments) {
    $result = & docker @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Docker operation $($Arguments[0]) failed in the disposable fixture." }
    return $result
}
function New-FixtureSecret {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [Convert]::ToHexString($bytes).ToLowerInvariant()
}
function Save-FixtureJson([string]$Name, $Value) {
    [IO.File]::WriteAllText((Join-Path $folder $Name), ($Value | ConvertTo-Json -Depth 25), [Text.UTF8Encoding]::new($false))
}
function Wait-FixtureOwner {
    $inspection = (Invoke-DockerChecked @('inspect',$owner) | Out-String | ConvertFrom-Json)[0]
    $port = $inspection.NetworkSettings.Ports.'5121/tcp'[0].HostPort
    if ($port -notmatch '^\d+$') { throw 'Disposable owner has no published port.' }
    $script:base = "http://127.0.0.1:$port"
    for ($i=0; $i -lt 90; $i++) {
        try {
            $ready = Invoke-RestMethod -Uri "$base/internal/health/ready" -Headers @{'X-Monergy-Tenant-Provisioning'=$token} -TimeoutSec 2
            if ($ready.status -eq 'ready') { return }
        } catch { }
        Start-Sleep -Seconds 1
    }
    throw 'Disposable provisioning owner did not become ready.'
}
function New-FixtureTenant([string]$TenantId) {
    $now = [DateTimeOffset]::UtcNow.ToString('o')
    if ([string]::IsNullOrWhiteSpace($TenantId)) { $TenantId = "tenant-$([Guid]::NewGuid().ToString('N'))" }
    return [ordered]@{
        tenantId=$TenantId; requestId="fixture-$([Guid]::NewGuid().ToString('N'))"
        organizationName='Disposable fixture'; displayName='Disposable fixture'; countryCode='IN'; timeZone='UTC'
        environment='LOCAL'; initialAdministratorEmail='fixture-admin@example.test'; placementMode='Shared'
        state='Active'; configurationVersion=1; receipts=@(); lastFailureCode=$null; createdAt=$now; updatedAt=$now
        organizationId="org-$([Guid]::NewGuid().ToString('N'))"; endpoint=$null
    }
}
function Invoke-FixtureProvisioning($Tenant) {
    foreach ($step in @('PlacementResolved','ServiceDatabasesProvisioned','ServiceMigrationsApplied')) {
        $result = Invoke-RestMethod -Method Post -Uri "$base/internal/local/v1/tenants/$($Tenant.tenantId)/steps/$step" `
            -Headers @{'X-Monergy-Tenant-Provisioning'=$token} -ContentType 'application/json' `
            -Body ($Tenant | ConvertTo-Json -Depth 20) -TimeoutSec 120
        if (-not $result.succeeded) {
            & docker logs $owner 2>&1 | Select-String 'Migration failed for ' | ForEach-Object { Write-Output $_.Line }
            throw "Disposable provisioning failed at $step ($($result.failureCode))."
        }
    }
}
function Get-FixtureDatabase($Tenant) {
    $hash = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($Tenant.tenantId))
    return 'pa2_' + [Convert]::ToHexString($hash).ToLowerInvariant().Substring(0,12) + '_ci'
}
function Invoke-FixtureSql([string]$Database, [string]$Sql) {
    return (Invoke-DockerChecked @('exec',$postgres,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d',$Database,'-At','-c',$Sql) | Out-String).Trim()
}
function Assert-FixturePrivileges([string]$Database, [bool]$Insert) {
    $role = "${Database}_runtime"
    $actual = Invoke-FixtureSql $Database "SELECT has_table_privilege('$role','customer_identity.customer_owner_link_receipts','INSERT'),has_table_privilege('$role','customer_identity.customer_owner_link_receipts','UPDATE'),has_table_privilege('$role','customer_identity.customer_owner_link_receipts','DELETE'),has_table_privilege('$role','customer_identity.customer_owner_link_receipts','TRUNCATE');"
    $expected = if ($Insert) { 't|f|f|f' } else { 'f|f|f|f' }
    if ($actual -ne $expected) { throw "Unexpected disposable receipt privileges: $actual (expected $expected)." }
}
try {
    New-Item -ItemType Directory -Path $folder | Out-Null
    $token = New-FixtureSecret
    $password = New-FixtureSecret
    [IO.File]::WriteAllText((Join-Path $folder 'pg-password'), $password, [Text.UTF8Encoding]::new($false))
    Save-FixtureJson 'registry.json' @{schemaVersion=2; tenants=@()}
    $bindingTokens = @{}
    foreach ($service in @('access-management','customer-identity','audit','consent','application-case')) {
        $bindingTokens[$service] = New-FixtureSecret
    }
    Save-FixtureJson 'appsettings.Development.json' @{ Monergy=@{ ExecutionZone='LOCAL'; TenantProvisioning=@{
        Token=$token; ClusterConnection="Host=postgres;Database=postgres;Username=postgres;Password=$password;Timeout=10;Include Error Detail=false"
        StatePath='/fixture/state.json'; RegistryPath='/fixture/registry.json'; BindingSecretsPath='/fixture/secrets.json'
        BindingProtectionKey=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        BindingTokens=$bindingTokens; CustomerIdentityUrl='http://127.0.0.1:5101/'; CustomerIdentityToken=(New-FixtureSecret)
    } } }
    & dotnet publish (Join-Path $PSScriptRoot 'Monergy.TenantProvisioningOwner/Monergy.TenantProvisioningOwner.csproj') `
        -c Release --no-restore -o (Join-Path $folder 'published') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Disposable owner publish failed.' }
    Invoke-DockerChecked @('network','create',$network) | Out-Null; $createdNetwork = $true
    Invoke-DockerChecked @('run','-d','--name',$postgres,'--network',$network,'--network-alias','postgres','-p','127.0.0.1::5432',
        '--tmpfs','/var/lib/postgresql','--mount',"type=bind,source=$folder,target=/fixture,readonly",
        '-e','POSTGRES_PASSWORD_FILE=/fixture/pg-password','postgres:18.6') | Out-Null; $createdPostgres = $true
    $pgReady = $false
    for ($i=0; $i -lt 90; $i++) {
        & docker exec $postgres pg_isready -U postgres -d postgres *> $null
        if ($LASTEXITCODE -eq 0) { $pgReady = $true; break }
        Start-Sleep -Seconds 1
    }
    if (-not $pgReady) { throw 'Disposable PostgreSQL did not become ready.' }
    # The normal LOCAL bootstrap creates this cluster role before tenant migrations.
    Invoke-FixtureSql 'postgres' 'CREATE ROLE monergy_audit_runtime NOLOGIN;' | Out-Null
    Invoke-DockerChecked @('run','-d','--name',$owner,'--network',$network,'-p','127.0.0.1::5121',
        '--mount',"type=bind,source=$folder,target=/fixture",'-e','ASPNETCORE_ENVIRONMENT=Development',
        $RuntimeImage,'/fixture/published/Monergy.TenantProvisioningOwner.dll','--urls','http://0.0.0.0:5121','--contentRoot','/fixture') | Out-Null
    $createdOwner = $true
    Wait-FixtureOwner
    $tenant = New-FixtureTenant 'T001'
    Invoke-FixtureProvisioning $tenant
    $database = Get-FixtureDatabase $tenant
    Assert-FixturePrivileges $database $true
    # Deliberately revoke only in the disposable fixture to simulate an older tenant.
    Invoke-FixtureSql $database "REVOKE INSERT ON customer_identity.customer_owner_link_receipts FROM `"${database}_runtime`";" | Out-Null
    Assert-FixturePrivileges $database $false
    $numeric = @{} + $tenant; $numeric.placementMode = 0; $numeric.state = 3
    Save-FixtureJson 'registry.json' @{schemaVersion=2; tenants=@($numeric)}
    Invoke-DockerChecked @('restart',$owner) | Out-Null; Wait-FixtureOwner
    Assert-FixturePrivileges $database $true
    Invoke-DockerChecked @('restart',$owner) | Out-Null; Wait-FixtureOwner
    Assert-FixturePrivileges $database $true
    $newTenant = New-FixtureTenant 'T002'
    Invoke-FixtureProvisioning $newTenant
    Assert-FixturePrivileges (Get-FixtureDatabase $newTenant) $true
    Write-Output 'PASS: normal provisioning, missing INSERT detection, startup repair, repeat startup, least privilege, new tenant grants (6 checks).'
    # Run the existing owner-level concurrency and cross-tenant regression against
    # these disposable, normally migrated databases. No retained profile is used.
    $pgInspection = (Invoke-DockerChecked @('inspect',$postgres) | Out-String | ConvertFrom-Json)[0]
    $pgPort = $pgInspection.NetworkSettings.Ports.'5432/tcp'[0].HostPort
    $saved = @{}
    try {
        foreach ($entry in @(@('T001',$tenant),@('T002',$newTenant))) {
            $db = Get-FixtureDatabase $entry[1]
            foreach ($scope in @('owner','runtime')) {
                $variable = "AM05_CI_$($entry[0])_$($scope.ToUpperInvariant())"
                $saved[$variable] = [Environment]::GetEnvironmentVariable($variable, 'Process')
                $fixturePassword = New-FixtureSecret
                Invoke-FixtureSql $db "ALTER ROLE `"${db}_$scope`" PASSWORD '$fixturePassword';" | Out-Null
                [Environment]::SetEnvironmentVariable($variable, "Host=127.0.0.1;Port=$pgPort;Database=$db;Username=${db}_$scope;Password=$fixturePassword;Pooling=false;Include Error Detail=false", 'Process')
            }
        }
        & dotnet test (Join-Path $PSScriptRoot '../../tests/persistence/Monergy.AccessIntegration.Tests/Monergy.AccessIntegration.Tests.csproj') `
            -c Release --no-restore --filter 'FullyQualifiedName~PostgresExistingCustomerLinkTests.ConcurrentAndCrossTenantLinksFailClosedWithoutDuplicateReceipts'
        if ($LASTEXITCODE -ne 0) { throw 'Disposable cross-tenant owner regression failed.' }
    } finally {
        foreach ($variable in $saved.Keys) { [Environment]::SetEnvironmentVariable($variable, $saved[$variable], 'Process') }
    }
} finally {
    if ($createdOwner) { & docker rm -f $owner *> $null }
    if ($createdPostgres) { & docker rm -f $postgres *> $null }
    if ($createdNetwork) { & docker network rm $network *> $null }
    if (Test-Path -LiteralPath $folder) {
        $resolved = (Resolve-Path -LiteralPath $folder).Path
        $expected = [IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetTempPath()) $network))
        if ($resolved -eq $expected -and (Split-Path -Leaf $resolved) -eq $network) {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        } else { throw 'Disposable fixture cleanup path did not match.' }
    }
}
