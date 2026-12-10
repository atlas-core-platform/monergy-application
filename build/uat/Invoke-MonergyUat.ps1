[CmdletBinding()]
param(
    [ValidateSet('Prepare','Start','Status','Stop','Verify','Credentials','Welcome','RepairPermissions','Reset')][string]$Action = 'Start',
    [ValidatePattern('^[a-z][a-z0-9-]{0,30}$')][string]$Profile = 'default',
    [ValidateRange(1024,65535)][int]$Port = 4173,
    [ValidateSet('T001','T002')][string]$Tenant = 'T001',
    [ValidateSet('A900','A100','A200','A300','A400','A500','A600','A700','A800','A850','A950')][string]$Actor = 'A900',
    [switch]$ConfirmReset,
    [switch]$EnableOnboarding,
    [switch]$EnableEmailAccess,
    [switch]$EnableCustomerRegistration,
    [switch]$EnablePersonaLogin,
    [switch]$EnablePersonaTesterActivation,
    [switch]$EnableAssistant,
    [switch]$DisableAssistant,
    [string]$SystemExpertRoot,
    [string]$AssistantPublishedResolutionsFile,
    [string]$AccountAgreementFile,
    [string]$EmailConfigurationFile,
    [string]$GoogleDriveConfigurationFile,
    [string]$OneDriveConfigurationFile,
    [string]$AiModelConfigurationFile,
    [string]$KycConfigurationFile,
    [string]$EvidencePersistenceConfigurationFile,
    [string]$FinancialPersistenceConfigurationFile,
    [string]$JobManagementPersistenceConfigurationFile,
    [string]$FinancialRulesPersistenceConfigurationFile,
    [switch]$RequireRetainedEvidenceAndFinancialProfile,
    [switch]$RequireRetainedDocumentProcessing,
    [switch]$RequireRetainedFinancialRules,
    [string]$ClassificationConfigurationFile,
    [switch]$RequireCustomerSetup,
    [switch]$EnableCustomerPan
)
$ErrorActionPreference = 'Stop'
if ($EnablePersonaLogin -and (-not $EnableOnboarding -or (-not $EnableEmailAccess -and -not $EnablePersonaTesterActivation))) { throw 'Persona login requires a named onboarding profile and either email activation or protected tester activation.' }
if ($EnablePersonaTesterActivation -and (-not $EnablePersonaLogin -or -not $EnableOnboarding)) { throw 'Tester activation requires -EnableOnboarding and -EnablePersonaLogin.' }
if ($EnablePersonaTesterActivation -and $EnableEmailAccess) { throw 'Select either tester activation without SMTP or the production-like email activation flow.' }
if ($EnableCustomerRegistration -and (-not $EnableEmailAccess -or -not $EnableOnboarding -or [string]::IsNullOrWhiteSpace($AccountAgreementFile))) { throw 'Customer registration requires onboarding, email access and published account agreements.' }
if ($EnableCustomerRegistration) { $RequireCustomerSetup=$true }
if ($RequireCustomerSetup -and (-not $EnableEmailAccess -or -not $EnableOnboarding)) { throw 'Required customer setup needs -EnableOnboarding and -EnableEmailAccess.' }
if ($EnableOnboarding -and $Profile -eq 'default') { throw 'Use a new named profile for onboarding, for example -Profile onboarding -EnableOnboarding. The retained default profile is not upgraded.' }
Set-StrictMode -Version Latest
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$folder = Join-Path $repository ".artifacts/uat/$Profile"
$profileFile = Join-Path $folder 'profile.json'
$windows = $env:OS -eq 'Windows_NT'
. (Join-Path $PSScriptRoot 'Assistant.Local.ps1')
$assistantProfileExisted = Test-Path -LiteralPath $profileFile -PathType Leaf
if ($EnableAssistant -and $DisableAssistant) { throw 'Select either EnableAssistant or DisableAssistant.' }
if ($DisableAssistant -and -not $assistantProfileExisted) { throw 'DisableAssistant requires an existing Assistant profile; no profile will be created.' }
if ($EnableAssistant -and -not $EnableOnboarding -and -not $assistantProfileExisted) { throw 'EnableAssistant requires a new named onboarding profile.' }
if ($EnableAssistant -and -not $assistantProfileExisted) { Get-AssistantRuntimeIdentity | Out-Null; Get-AssistantExpertIdentity $SystemExpertRoot | Out-Null }
function Secret { $bytes = New-Object byte[] 32; $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }; return ([BitConverter]::ToString($bytes)).Replace('-','').ToLowerInvariant() }
# Compatible with Windows PowerShell 5.1 (.NET Framework) and PowerShell 7.
function Convert-HexToBase64([string]$Hex) {
    if ($Hex -notmatch '^[0-9a-fA-F]{64}$') { throw 'Invalid UAT encryption key. Restore the matching profile; do not rotate retained encryption keys.' }
    $bytes = New-Object byte[] 32
    for ($index = 0; $index -lt 32; $index++) {
        $bytes[$index] = [Convert]::ToByte($Hex.Substring($index * 2, 2), 16)
    }
    return [Convert]::ToBase64String($bytes)
}
function Save-Text($name, $value) { [IO.File]::WriteAllText((Join-Path $folder $name), $value, (New-Object Text.UTF8Encoding($false))) }
function Save-Json($name, $value) { Save-Text $name ($value | ConvertTo-Json -Depth 30) }
function Assert-ProfileReadable {
    foreach ($file in Get-ChildItem -LiteralPath $folder -Force -File) {
        $stream = $null
        try { $stream = [IO.File]::OpenRead($file.FullName) }
        catch { throw "Cannot read local UAT file '$($file.Name)'. Run -Action RepairPermissions with the Windows account that created this profile; keep its credentials and database volume intact." }
        finally { if ($null -ne $stream) { $stream.Dispose() } }
    }
}
function Repair-EmptyLegacyProvisioningPath {
    # Docker may have created an absent JSON bind source as a directory.
    # Only repair this exact plain, empty directory; never follow links.
    if ($Action -notin @('Prepare','Start')) { return }
    $path = Join-Path $folder 'tenant-provisioning.json'
    if (-not (Test-Path -LiteralPath $path)) { return }
    $item = Get-Item -LiteralPath $path -Force
    if (-not $item.PSIsContainer) { return }
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        @(Get-ChildItem -LiteralPath $path -Force -ErrorAction Stop).Count -ne 0) {
        throw 'tenant-provisioning.json is a non-empty directory or filesystem link. Its contents were preserved; inspect before restarting.'
    }
    Remove-Item -LiteralPath $path -Force -ErrorAction Stop
    Write-Host 'Repaired empty legacy tenant-provisioning.json directory without changing retained credentials.'
}
function Protect-Files {
    if ($windows) {
        # Use SID-based explicit ACLs on each file. Do not recursively remove inherited
        # file permissions while relying on a directory inheritance grant to restore them.
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $system = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
        $directory = Get-Item -LiteralPath $folder -Force
        if (-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'UAT profile must be a real directory, not a link.' }
        $directoryAcl = New-Object Security.AccessControl.DirectorySecurity
        $directoryAcl.SetAccessRuleProtection($true, $false)
        $directoryAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
        $directoryAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($system, 'ReadAndExecute', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
        Set-Acl -LiteralPath $folder -AclObject $directoryAcl
        foreach ($file in Get-ChildItem -LiteralPath $folder -Force) {
            if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected directory or link in the UAT credential profile; permissions were not followed outside the profile.' }
            $fileAcl = New-Object Security.AccessControl.FileSecurity
            $fileAcl.SetAccessRuleProtection($true, $false)
            $fileAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'Allow'))
            $fileAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($system, 'Read', 'Allow'))
            Set-Acl -LiteralPath $file.FullName -AclObject $fileAcl
        }
    } else {
        & chmod 700 $folder
        if ($LASTEXITCODE -ne 0) { throw 'Could not restrict the local UAT profile directory.' }
        Get-ChildItem -LiteralPath $folder -File | ForEach-Object {
            & chmod 600 $_.FullName
            if ($LASTEXITCODE -ne 0) { throw 'Could not restrict a local UAT credential file.' }
        }
    }
    Assert-ProfileReadable
}
function Invoke-UatDocker([string[]]$Arguments) {
    & docker @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Docker command failed: $($Arguments[0])" }
}
function Compose([string[]]$Arguments) {
    $composeArgs = @('compose','--env-file',(Join-Path $folder 'compose.env'),'-f',(Join-Path $PSScriptRoot 'compose.yml'),'--project-name',"monergy-uat-$($state.instanceId.Substring(0,8))")
    if ($null -ne $state.PSObject.Properties['assistant'] -and $state.assistant.enabled) { $composeArgs += @('-f',(Join-Path $PSScriptRoot 'compose.assistant.yml')) }
    if ($null -ne $state.PSObject.Properties['assistant'] -and $state.assistant.enabled -and
        $null -ne $state.assistant.PSObject.Properties['publishedResolutionsSha256']) { $composeArgs += @('-f',(Join-Path $PSScriptRoot 'compose.assistant-resolutions.yml')) }
    if ($onboarding) { $composeArgs += @('--profile','document-security','--profile','onboarding') }
    Invoke-UatDocker ($composeArgs + $Arguments)
}
function Connection($database, $scope) {
    $password = $database."${scope}Password"
    return "Host=postgres;Database=$($database.name);Username=$($database.name)_$scope;Password=$password;Timeout=5;Include Error Detail=false"
}
if ($Action -eq 'RepairPermissions') {
    if (-not (Test-Path -LiteralPath $folder -PathType Container)) { throw 'No existing UAT profile to repair. Run Prepare or Start first.' }
    Protect-Files
    Write-Host 'UAT profile permissions repaired and file reads verified. Credentials and file contents are unchanged.'
    return
}
# Restore access before reading an existing profile; never replace an unreadable key file.
if ($Action -in @('Prepare','Start') -and (Test-Path -LiteralPath $folder -PathType Container)) { Repair-EmptyLegacyProvisioningPath; Protect-Files }
if (-not (Test-Path $profileFile)) {
    if ($Action -notin @('Prepare','Start')) { throw 'No local UAT profile. Run Prepare or Start first.' }
    if (Test-Path $folder) { throw 'Incomplete profile directory exists. Recover its matching credentials before proceeding; do not overwrite a retained database profile.' }
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
    Protect-Files
    $databases = @(); $identities = @()
    foreach ($tenantId in @('T001','T002')) {
        $ownerServices = @('am','customer-identity','audit')
        if ($EnableOnboarding) { $ownerServices += @('consent','application-case') }
        foreach ($service in $ownerServices) {
            $databases += @{ service=$service; tenant=$tenantId; name=('uat_'+$service.Replace('-','_')+'_'+$tenantId.ToLowerInvariant()); ownerPassword=(Secret); runtimePassword=(Secret); deliveryPassword=$(if ($service -eq 'am') { Secret } else { $null }) }
        }
        $localActors = @('A900','A100','A300','A400','A500','A600','A700','A800','A850')
        if ($EnableOnboarding) { $localActors += 'A200' }
        foreach ($actorId in $localActors) { $identities += @{ tenantId=$tenantId; actorId=$actorId; token=(Secret) } }
    }
    $new = @{ instanceId=[Guid]::NewGuid().ToString('N'); postgresPassword=(Secret); databases=$databases; identities=$identities; platformAuthority=@{ actorId='A950'; token=(Secret) }; tokens=@{}; port=$Port; onboarding=[bool]$EnableOnboarding }
    foreach ($name in @('membership','context','provisioning','identityEvent','auditEvent','jobAuditEvent','financialAuditEvent','customerContext','consent','recipientLabel','evidenceIntake','evidenceProcessing','jobControl','documentControl','reportJobControl')) { $new.tokens[$name] = Secret }
    Save-Json 'profile.json' $new
}
$state = Get-Content $profileFile -Raw | ConvertFrom-Json
# Legacy profiles have no onboarding flag. Keep their original mode and port.
# Required persisted identity/credential fields must never be silently regenerated.
foreach ($name in @('instanceId','postgresPassword','databases','identities','tokens','port')) {
    if ($null -eq $state -or $null -eq $state.PSObject.Properties[$name] -or $null -eq $state.$name) {
        throw "UAT profile is missing required field '$name'. Restore its matching profile; do not reset retained data."
    }
}
if ($null -ne $state.PSObject.Properties['onboarding'] -and $state.onboarding -isnot [bool]) {
    throw 'UAT profile onboarding must be a JSON boolean.'
}
foreach ($name in @('membership','context','provisioning','identityEvent','auditEvent')) {
    if ($null -eq $state.tokens.PSObject.Properties[$name] -or [string]::IsNullOrWhiteSpace([string]$state.tokens.$name)) {
        throw "UAT profile is missing retained token '$name'. Restore its matching credentials; existing tokens will not be replaced."
    }
}
$Port = [int]$state.port
$onboarding = ($null -ne $state.PSObject.Properties['onboarding']) -and [bool]$state.onboarding
if ($Action -in @('Prepare','Start')) { Initialize-AssistantProfile $assistantProfileExisted }
# Phase 3 adds persona workspaces and the durable Application & Case owner without
# rotating or replacing retained credentials. Existing profiles receive only missing keys.
if ($Action -in @('Prepare','Start')) {
    $profileChanged = $false
    if ($null -eq $state.PSObject.Properties['platformAuthority']) {
        $state | Add-Member -NotePropertyName platformAuthority -NotePropertyValue ([pscustomobject]@{ actorId='A950'; token=(Secret) })
        $profileChanged = $true
    }
    foreach ($tenantId in @('T001','T002')) {
        if (-not @($state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A400' }).Count) {
            $state.identities += [pscustomobject]@{ tenantId=$tenantId; actorId='A400'; token=(Secret) }
            $profileChanged = $true
        }
        if (-not @($state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A500' }).Count) {
            $state.identities += [pscustomobject]@{ tenantId=$tenantId; actorId='A500'; token=(Secret) }
            $profileChanged = $true
        }
        if (-not @($state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A600' }).Count) {
            $state.identities += [pscustomobject]@{ tenantId=$tenantId; actorId='A600'; token=(Secret) }
            $profileChanged = $true
        }
        if (-not @($state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A700' }).Count) {
            $state.identities += [pscustomobject]@{ tenantId=$tenantId; actorId='A700'; token=(Secret) }
            $profileChanged = $true
        }
        if (-not @($state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A800' }).Count) {
            $state.identities += [pscustomobject]@{ tenantId=$tenantId; actorId='A800'; token=(Secret) }
            $profileChanged = $true
        }
        if (-not @($state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A850' }).Count) {
            $state.identities += [pscustomobject]@{ tenantId=$tenantId; actorId='A850'; token=(Secret) }
            $profileChanged = $true
        }
        if ($onboarding -and -not @($state.databases | Where-Object { $_.tenant -eq $tenantId -and $_.service -eq 'application-case' }).Count) {
            $state.databases += [pscustomobject]@{
                service='application-case'; tenant=$tenantId; name=('uat_application_case_'+$tenantId.ToLowerInvariant())
                ownerPassword=(Secret); runtimePassword=(Secret); deliveryPassword=$null
            }
            $profileChanged = $true
        }
    }
    if ($profileChanged) { Save-Json 'profile.json' $state; Protect-Files }
}
if ($EnableCustomerPan -and -not $onboarding) { throw 'Customer PAN requires an onboarding profile.' }
if ($EnableEmailAccess -and -not $onboarding) { throw 'Customer email access requires an onboarding profile with verified customer ownership.' }
$emailConfiguration = $null
if ($EnableEmailAccess -and $Action -in @('Prepare','Start')) {
    if (-not [string]::IsNullOrWhiteSpace($EmailConfigurationFile)) {
        $emailFile = Get-Item -LiteralPath $EmailConfigurationFile -ErrorAction Stop
        if ($emailFile.PSIsContainer -or $emailFile.Length -gt 16384) { throw 'Invalid email configuration file.' }
        $emailConfiguration = Get-Content -LiteralPath $emailFile.FullName -Raw -Encoding utf8 | ConvertFrom-Json
        foreach ($name in @('SmtpHost','SmtpUser','SmtpPassword','From')) {
            if ($null -eq $emailConfiguration.PSObject.Properties[$name] -or [string]::IsNullOrWhiteSpace([string]$emailConfiguration.$name)) { throw "Email configuration requires $name." }
        }
    } else {
        foreach ($name in @('MONERGY_EMAIL_SMTP_HOST','MONERGY_EMAIL_SMTP_USER','MONERGY_EMAIL_SMTP_PASSWORD','MONERGY_EMAIL_FROM')) {
            if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) { throw "Customer email delivery requires $name or -EmailConfigurationFile." }
        }
        $emailConfiguration = [pscustomobject]@{ SmtpHost=$env:MONERGY_EMAIL_SMTP_HOST; SmtpUser=$env:MONERGY_EMAIL_SMTP_USER; SmtpPassword=$env:MONERGY_EMAIL_SMTP_PASSWORD; From=$env:MONERGY_EMAIL_FROM; SmtpPort=$env:MONERGY_EMAIL_SMTP_PORT }
    }
}
# Opt-in durable Evidence configuration is retained in the protected profile for subsequent starts.
$evidencePersistence = $null
$evidenceConfigPath = Join-Path $folder 'evidence-persistence.json'
if (-not [string]::IsNullOrWhiteSpace($EvidencePersistenceConfigurationFile)) { $evidenceConfigPath = $EvidencePersistenceConfigurationFile }
if (Test-Path -LiteralPath $evidenceConfigPath) {
    if (-not $onboarding) { throw 'Durable Evidence configuration requires an onboarding profile.' }
    $evidenceFile = Get-Item -LiteralPath $evidenceConfigPath -ErrorAction Stop
    if ($evidenceFile.PSIsContainer -or $evidenceFile.Length -gt 65536) { throw 'Invalid Evidence persistence configuration file.' }
    $evidencePersistence = Get-Content -LiteralPath $evidenceFile.FullName -Raw -Encoding utf8 | ConvertFrom-Json
    if ($null -eq $evidencePersistence -or $null -eq $evidencePersistence.PSObject.Properties['RuntimeConnections'] -or
        $null -eq $evidencePersistence.PSObject.Properties['S3']) { throw 'Evidence persistence requires RuntimeConnections and S3 settings.' }
    $bindings = @($evidencePersistence.RuntimeConnections.PSObject.Properties)
    if ($bindings.Count -eq 0) { throw 'Evidence persistence requires at least one tenant database.' }
    foreach ($binding in $bindings) {
        if ($binding.Name -notin @('T001','T002') -or [string]::IsNullOrWhiteSpace([string]$binding.Value)) { throw 'Invalid Evidence tenant database binding.' }
    }
    foreach ($name in @('Endpoint','Bucket','AccessKey','SecretKey')) {
        if ($null -eq $evidencePersistence.S3.PSObject.Properties[$name] -or [string]::IsNullOrWhiteSpace([string]$evidencePersistence.S3.$name)) { throw "Evidence S3 configuration requires $name." }
    }
    if ($Action -in @('Prepare','Start') -and -not $RequireRetainedEvidenceAndFinancialProfile) {
        Save-Json 'evidence-persistence.json' $evidencePersistence
        Protect-Files
    }
} elseif (-not [string]::IsNullOrWhiteSpace($EvidencePersistenceConfigurationFile)) { throw 'Evidence persistence configuration file was not found.' }
# Optional physical Financial Profile uses the existing D09 PostgreSQL
# repository and an operator-provisioned, migrated, least-privilege database.
# The default onboarding profile deliberately remains in-memory.
$financialPersistence = $null
$financialConfigPath = Join-Path $folder 'financial-persistence.json'
if (-not [string]::IsNullOrWhiteSpace($FinancialPersistenceConfigurationFile)) { $financialConfigPath = $FinancialPersistenceConfigurationFile }
if (Test-Path -LiteralPath $financialConfigPath) {
    if (-not $onboarding) { throw 'Financial Profile persistence requires an onboarding profile.' }
    $financialFile = Get-Item -LiteralPath $financialConfigPath -ErrorAction Stop
    if ($financialFile.PSIsContainer -or $financialFile.Length -gt 16384) { throw 'Invalid Financial Profile persistence file.' }
    $financialPersistence = Get-Content -LiteralPath $financialFile.FullName -Raw -Encoding utf8 | ConvertFrom-Json
    if ($null -eq $financialPersistence -or @($financialPersistence.PSObject.Properties.Name).Count -ne 1 -or
        $financialPersistence.PSObject.Properties.Name -notcontains 'RuntimeConnection' -or
        $financialPersistence.RuntimeConnection -isnot [string] -or
        [string]::IsNullOrWhiteSpace([string]$financialPersistence.RuntimeConnection)) {
        throw 'Financial Profile persistence requires only a nonempty RuntimeConnection.'
    }
    if ($Action -in @('Prepare','Start')) {
        $currentFinancial = Join-Path $folder 'financial-profile.json'
        if (Test-Path -LiteralPath $currentFinancial) {
            $priorFinancial = Get-Content -LiteralPath $currentFinancial -Raw -Encoding utf8 | ConvertFrom-Json
            if ($priorFinancial.Monergy.ReferenceAdapters -eq 'true') {
                throw 'Cannot convert a retained in-memory Financial Profile to durable storage in place. Create a new named UAT profile; temporary facts are not migrated.'
            }
        }
        if (-not $RequireRetainedEvidenceAndFinancialProfile) {
            Save-Json 'financial-persistence.json' $financialPersistence
            Protect-Files
        }
    }
} elseif (-not [string]::IsNullOrWhiteSpace($FinancialPersistenceConfigurationFile)) {
    throw 'Financial Profile persistence configuration file was not found.'
}
# Optional durable Job Management is required when restart acceptance must preserve
# processing receipts/results rather than only their downstream owner records.
$jobManagementPersistence = $null
$jobManagementConfigPath = Join-Path $folder 'job-management-persistence.json'
if (-not [string]::IsNullOrWhiteSpace($JobManagementPersistenceConfigurationFile)) { $jobManagementConfigPath = $JobManagementPersistenceConfigurationFile }
if (Test-Path -LiteralPath $jobManagementConfigPath) {
    if (-not $onboarding) { throw 'Job Management persistence requires an onboarding profile.' }
    $jobManagementFile = Get-Item -LiteralPath $jobManagementConfigPath -ErrorAction Stop
    if ($jobManagementFile.PSIsContainer -or $jobManagementFile.Length -gt 16384) { throw 'Invalid Job Management persistence file.' }
    $jobManagementPersistence = Get-Content -LiteralPath $jobManagementFile.FullName -Raw -Encoding utf8 | ConvertFrom-Json
    if ($null -eq $jobManagementPersistence -or @($jobManagementPersistence.PSObject.Properties.Name).Count -ne 1 -or
        $jobManagementPersistence.PSObject.Properties.Name -notcontains 'RuntimeConnection' -or
        $jobManagementPersistence.RuntimeConnection -isnot [string] -or
        [string]::IsNullOrWhiteSpace([string]$jobManagementPersistence.RuntimeConnection)) {
        throw 'Job Management persistence requires only a nonempty RuntimeConnection.'
    }
    if ($Action -in @('Prepare','Start') -and -not $RequireRetainedDocumentProcessing) {
        Save-Json 'job-management-persistence.json' $jobManagementPersistence
        Protect-Files
    }
} elseif (-not [string]::IsNullOrWhiteSpace($JobManagementPersistenceConfigurationFile)) {
    throw 'Job Management persistence configuration file was not found.'
}
# Financial Rules calculation receipts use their existing D09 PostgreSQL repository
# only when the operator explicitly supplies and retains its runtime connection.
$financialRulesPersistence = $null
$financialRulesConfigPath = Join-Path $folder 'financial-rules-persistence.json'
if (-not [string]::IsNullOrWhiteSpace($FinancialRulesPersistenceConfigurationFile)) { $financialRulesConfigPath = $FinancialRulesPersistenceConfigurationFile }
if (Test-Path -LiteralPath $financialRulesConfigPath) {
    if (-not $onboarding) { throw 'Financial Rules persistence requires an onboarding profile.' }
    $financialRulesFile = Get-Item -LiteralPath $financialRulesConfigPath -ErrorAction Stop
    if ($financialRulesFile.PSIsContainer -or $financialRulesFile.Length -gt 16384) { throw 'Invalid Financial Rules persistence file.' }
    $financialRulesPersistence = Get-Content -LiteralPath $financialRulesFile.FullName -Raw -Encoding utf8 | ConvertFrom-Json
    if ($null -eq $financialRulesPersistence -or @($financialRulesPersistence.PSObject.Properties.Name).Count -ne 1 -or
        $financialRulesPersistence.PSObject.Properties.Name -notcontains 'RuntimeConnection' -or
        $financialRulesPersistence.RuntimeConnection -isnot [string] -or
        [string]::IsNullOrWhiteSpace([string]$financialRulesPersistence.RuntimeConnection)) {
        throw 'Financial Rules persistence requires only a nonempty RuntimeConnection.'
    }
    if ($Action -in @('Prepare','Start')) {
        Save-Json 'financial-rules-persistence.json' $financialRulesPersistence
        Protect-Files
    }
} elseif (-not [string]::IsNullOrWhiteSpace($FinancialRulesPersistenceConfigurationFile)) {
    throw 'Financial Rules persistence configuration file was not found.'
} elseif ($Action -in @('Prepare','Start')) {
    $currentRules = Join-Path $folder 'financial-rules.json'
    if (Test-Path -LiteralPath $currentRules) {
        $priorRules = Get-Content -LiteralPath $currentRules -Raw -Encoding utf8 | ConvertFrom-Json
        if ($null -ne $priorRules.Monergy.PSObject.Properties['Persistence'] -and
            $priorRules.Monergy.Persistence.Provider -eq 'POSTGRESQL_S3') {
            throw 'Retained Financial Rules expects PostgreSQL but its protected persistence binding is unavailable. Restore financial-rules-persistence.json; in-memory fallback is prohibited.'
        }
    }
}
if ($RequireRetainedFinancialRules) {
    if ($null -eq $financialRulesPersistence) {
        throw 'Restart-retained Financial Rules requires its protected PostgreSQL runtime connection. In-memory calculation receipts cannot satisfy restart acceptance.'
    }
    if ($Action -eq 'Verify') {
        $rulesConfigFile = Join-Path $folder 'financial-rules.json'
        if (-not (Test-Path -LiteralPath $rulesConfigFile)) { throw 'Missing protected financial-rules runtime configuration.' }
        $rulesRuntimeConfig = Get-Content -LiteralPath $rulesConfigFile -Raw -Encoding utf8 | ConvertFrom-Json
        if ($rulesRuntimeConfig.Monergy.ReferenceAdapters -ne 'false' -or
            $rulesRuntimeConfig.Monergy.Persistence.Provider -ne 'POSTGRESQL_S3' -or
            [string]::IsNullOrWhiteSpace([string]$rulesRuntimeConfig.Monergy.Persistence.FinancialRules.RuntimeConnection)) {
            throw 'Retained Financial Rules runtime is not explicitly PostgreSQL-backed. No restart-retention acceptance may be claimed.'
        }
    }
}
if ($RequireRetainedEvidenceAndFinancialProfile) {
    if ($null -eq $evidencePersistence -or $null -eq $financialPersistence) {
        throw 'Restart-retained Evidence AND Financial Profile requires both configured durable owner stores. Named Docker volumes alone do not preserve in-memory business records. Supply protected storage configurations in a new named profile; do not reset the retained profile.'
    }
    if ($Action -in @('Prepare','Start')) {
        # Do not leave a half-selected durable configuration when the caller
        # requests both stores but one validation or profile transition fails.
        Save-Json 'evidence-persistence.json' $evidencePersistence
        Save-Json 'financial-persistence.json' $financialPersistence
        Protect-Files
    }
    if ($Action -eq 'Verify') {
        foreach ($service in @('evidence','financial-profile')) {
            $configFile = Join-Path $folder "$service.json"
            if (-not (Test-Path -LiteralPath $configFile)) { throw "Missing protected $service runtime configuration." }
            $runtimeConfig = Get-Content -LiteralPath $configFile -Raw -Encoding utf8 | ConvertFrom-Json
            if ($runtimeConfig.Monergy.ReferenceAdapters -ne 'false' -or $runtimeConfig.Monergy.Persistence.Provider -ne 'POSTGRESQL_S3') {
                throw "Retained $service runtime still uses a non-durable business adapter. No restart-retention acceptance may be claimed."
            }
        }
    }
}
if ($RequireRetainedDocumentProcessing) {
    if ($null -eq $jobManagementPersistence) {
        throw 'Restart-retained document processing requires configured durable Job Management storage. Supply a protected runtime connection; do not reset the retained profile.'
    }
    if ($Action -in @('Prepare','Start')) {
        Save-Json 'job-management-persistence.json' $jobManagementPersistence
        Protect-Files
    }
    if ($Action -eq 'Verify') {
        $jobConfigFile = Join-Path $folder 'job-management.json'
        if (-not (Test-Path -LiteralPath $jobConfigFile)) { throw 'Missing protected Job Management runtime configuration.' }
        $jobRuntimeConfig = Get-Content -LiteralPath $jobConfigFile -Raw -Encoding utf8 | ConvertFrom-Json
        if ($jobRuntimeConfig.Monergy.ReferenceAdapters -ne 'false' -or
            $jobRuntimeConfig.Monergy.Persistence.Provider -ne 'POSTGRESQL_S3' -or
            [string]::IsNullOrWhiteSpace([string]$jobRuntimeConfig.Monergy.Persistence.JobManagement.RuntimeConnection)) {
            throw 'Retained Job Management runtime is not explicitly PostgreSQL-backed. No processing-result restart acceptance may be claimed.'
        }
    }
}
# Classification owner connections and explicit reviewer assignments remain operator supplied.
$classificationConfiguration = $null
$classificationConfigPath = Join-Path $folder 'classification.json'
if (-not [string]::IsNullOrWhiteSpace($ClassificationConfigurationFile)) { $classificationConfigPath = $ClassificationConfigurationFile }
if (Test-Path -LiteralPath $classificationConfigPath) {
    if (-not $onboarding) { throw 'Classification configuration requires an onboarding profile.' }
    $classificationFile = Get-Item -LiteralPath $classificationConfigPath
    if ($classificationFile.PSIsContainer -or $classificationFile.Length -gt 65536) { throw 'Invalid classification configuration file.' }
    $classificationConfiguration = Get-Content -LiteralPath $classificationFile.FullName -Raw -Encoding utf8 | ConvertFrom-Json
    foreach ($name in @('RuntimeConnections','Reviewers')) {
        if ($null -eq $classificationConfiguration -or $null -eq $classificationConfiguration.PSObject.Properties[$name] -or $null -eq $classificationConfiguration.$name) { throw "Classification configuration requires $name." }
    }
    $classificationBindings = @($classificationConfiguration.RuntimeConnections.PSObject.Properties)
    if ($classificationBindings.Count -eq 0) { throw 'Classification requires at least one tenant database.' }
    foreach ($binding in $classificationBindings) {
        if ($binding.Name -notin @('T001','T002') -or [string]::IsNullOrWhiteSpace([string]$binding.Value)) { throw 'Invalid classification tenant database binding.' }
    }
    foreach ($binding in $classificationConfiguration.Reviewers.PSObject.Properties) {
        if ($binding.Name -notin @($classificationBindings.Name)) { throw 'Classification reviewers require a configured tenant database.' }
        foreach ($reviewer in @($binding.Value)) { if ($reviewer -isnot [string] -or $reviewer -notmatch '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$') { throw 'Invalid classification reviewer assignment.' } }
    }
    if ($Action -in @('Prepare','Start')) { Save-Json 'classification.json' $classificationConfiguration; Protect-Files }
} elseif (-not [string]::IsNullOrWhiteSpace($ClassificationConfigurationFile)) { throw 'Classification configuration file was not found.' }
$kycTenants = @{}
if (-not [string]::IsNullOrWhiteSpace($KycConfigurationFile)) {
    if (-not $onboarding) { throw 'Basic KYC configuration requires an onboarding profile.' }
    $kycFile = Get-Item -LiteralPath $KycConfigurationFile -ErrorAction Stop
    if ($kycFile.PSIsContainer -or $kycFile.Length -gt 65536) { throw 'Invalid Basic KYC configuration file.' }
    $suppliedKyc = Get-Content -LiteralPath $kycFile.FullName -Raw -Encoding utf8 | ConvertFrom-Json
    foreach ($entry in $suppliedKyc.PSObject.Properties) {
        if ($entry.Name -notin @('T001','T002')) { throw 'Basic KYC has an unsupported tenant binding.' }
        $value = $entry.Value
        if ($null -eq $value.PSObject.Properties['Notice'] -or $null -eq $value.PSObject.Properties['Reviewers']) { throw 'Basic KYC requires published notice and named reviewer configuration.' }
        $kycTenants[$entry.Name] = @{ Enabled='true'; Notice=[string]$value.Notice; Reviewers=@($value.Reviewers) }
    }
}
$googleDriveTenants = @{}
if (-not [string]::IsNullOrWhiteSpace($GoogleDriveConfigurationFile)) {
    if (-not $onboarding) { throw 'Google Drive configuration requires an onboarding profile.' }
    $suppliedDrive = Get-Content -LiteralPath $GoogleDriveConfigurationFile -Raw | ConvertFrom-Json
    foreach ($entry in $suppliedDrive.PSObject.Properties) {
        if ($entry.Name -notin @('T001','T002')) { throw 'Google Drive configuration has an unsupported tenant binding.' }
        $value = $entry.Value
        if ([string]::IsNullOrWhiteSpace($value.ClientId) -or [string]::IsNullOrWhiteSpace($value.ClientSecret) -or
            $value.RedirectUri -ne "http://localhost:$Port/connections-api/local/v1/google-drive/callback") {
            throw 'Google Drive requires a client ID, client secret and the exact localhost callback for this UAT port.'
        }
        $googleDriveTenants[$entry.Name] = @{ Enabled='true'; ClientId=$value.ClientId; ClientSecret=$value.ClientSecret; RedirectUri=$value.RedirectUri }
    }
}
$oneDriveTenants = @{}
if (-not [string]::IsNullOrWhiteSpace($OneDriveConfigurationFile)) {
    if (-not $onboarding) { throw 'OneDrive configuration requires an onboarding profile.' }
    $suppliedDrive = Get-Content -LiteralPath $OneDriveConfigurationFile -Raw | ConvertFrom-Json
    foreach ($entry in $suppliedDrive.PSObject.Properties) {
        if ($entry.Name -notin @('T001','T002')) { throw 'OneDrive configuration has an unsupported tenant binding.' }
        $value = $entry.Value
        if ([string]::IsNullOrWhiteSpace($value.ClientId) -or [string]::IsNullOrWhiteSpace($value.ClientSecret) -or
            $value.RedirectUri -ne "http://localhost:$Port/connections-api/local/v1/onedrive/callback") {
            throw 'OneDrive requires a client ID, client secret and the exact localhost callback for this UAT port.'
        }
        $oneDriveTenants[$entry.Name] = @{ Enabled='true'; ClientId=$value.ClientId; ClientSecret=$value.ClientSecret; RedirectUri=$value.RedirectUri }
    }
}
$aiModelTenants = @{}
if (-not [string]::IsNullOrWhiteSpace($AiModelConfigurationFile)) {
    if (-not $onboarding) { throw 'AI model configuration requires an onboarding profile.' }
    $modelFile = Get-Item -LiteralPath $AiModelConfigurationFile -ErrorAction Stop
    if ($modelFile.PSIsContainer -or $modelFile.Length -gt 16384) { throw 'Invalid AI model configuration file.' }
    $suppliedModels = Get-Content -LiteralPath $modelFile.FullName -Raw -Encoding utf8 | ConvertFrom-Json
    foreach ($entry in $suppliedModels.PSObject.Properties) {
        if ($entry.Name -notin @('T001','T002')) { throw 'AI model configuration has an unsupported tenant binding.' }
        $value = $entry.Value
        foreach ($name in @('Endpoint','ApiKey','Model','ProviderLabel','Notice')) {
            if ([string]::IsNullOrWhiteSpace([string]$value.$name)) { throw "AI model configuration requires $name." }
        }
        $aiModelTenants[$entry.Name] = @{ Enabled='true'; Endpoint=$value.Endpoint; ApiKey=$value.ApiKey;
            Model=$value.Model; ProviderLabel=$value.ProviderLabel; Notice=$value.Notice }
    }
}
if ($EnableOnboarding -and -not $onboarding) { throw 'This profile predates onboarding. Create a new named profile; existing keys and tenant data will not be rewritten.' }
if ($Action -in @('Prepare','Start')) {
    $tokensChanged = $false
    $requiredTokens = @('jobAuditEvent','financialAuditEvent','productAuditEvent','platformIntegrationProtection','platformIntegrationRuntime')
    if ($EnableEmailAccess) { $requiredTokens += 'emailAccess' }
    if ($EnablePersonaTesterActivation) { $requiredTokens += @('personaTesterAccess','personaTesterChallenge') }
    if ($EnableCustomerRegistration) { $requiredTokens += 'customerEnrollment' }
    if ($EnableCustomerPan) { $requiredTokens += 'panProtection' }
    if ($onboarding) {
        $requiredTokens += @('customerContext','consent','evidenceIntake','evidenceProcessing','jobControl','documentControl','reportJobControl','recipientLabel','googleDriveProtection','oneDriveProtection','aiModelInternal','financialQaProtection',
            'tenantProvisioning','tenantBindingProtection','tenantBindingAccessManagement','tenantBindingCustomerIdentity','tenantBindingAudit','tenantBindingConsent','tenantBindingApplicationCase')
    }
    foreach ($name in $requiredTokens) {
        if ($null -eq $state.tokens.PSObject.Properties[$name]) {
            $state.tokens | Add-Member -NotePropertyName $name -NotePropertyValue (Secret)
            $tokensChanged = $true
        }
    }
    if ($tokensChanged) { Save-Json 'profile.json' $state; Protect-Files }
}
if ($Action -eq 'Credentials') {
    if ($Actor -eq 'A950') {
        if ($null -eq $state.PSObject.Properties['platformAuthority'] -or
            $state.platformAuthority.actorId -ne 'A950' -or [string]::IsNullOrWhiteSpace([string]$state.platformAuthority.token)) {
            throw 'The selected profile has no valid protected Platform tester authorization.'
        }
        Write-Host 'Local UAT only | protected Platform activation authorization | Actor A950 | not a login credential'
        Write-Output $state.platformAuthority.token
        return
    }
    $identity = $state.identities | Where-Object { $_.tenantId -eq $Tenant -and $_.actorId -eq $Actor }
    if ($null -eq $identity) { throw 'This actor has no key in the selected profile.' }
    $persona = switch ($Actor) {
        'A900' { 'Organization Administrator' }
        'A100' { 'Primary Customer' }
        'A200' { 'Additional Customer' }
        'A300' { 'Financial Advisor / configured reviewer' }
        'A400' { 'DSA / Case Manager' }
        'A500' { 'Lender Professional' }
        'A600' { 'Chartered Accountant / Financial Professional' }
        'A700' { 'Property Valuer' }
        'A800' { 'Legal Advisor / Advocate' }
        'A850' { 'Operations Support' }
    }
    Write-Host "Local UAT only | Tenant $Tenant | Actor $Actor | Persona $persona"
    Write-Output $identity.token
    return
}
if ($Action -eq 'Reset') {
    if (-not $ConfirmReset) { throw 'Reset deletes this profile UAT database volume and credentials. Repeat with -ConfirmReset only when that deletion is intended.' }
    Compose @('down','--volumes','--remove-orphans')
    Remove-Item $folder -Recurse -Force
    Write-Host 'Selected local UAT profile reset.'
    return
}
# Regenerate configuration only when preparing/starting, never during read-only status or verification.
if ($Action -in @('Prepare','Start')) {
    # Retain operator keys; never generate replacements.
    Save-Text 'postgres-password' $state.postgresPassword
    $ports = [ordered]@{ 'customer-identity'=5101; audit=5102; consent=5110; evidence=5111; 'document-intelligence'=5112; 'financial-profile'=5113; 'financial-rules'=5114; 'search-retrieval'=5115; reporting=5116; 'integration-gateway'=5117; 'job-management'=5118; 'ai-intelligence'=5119; 'application-case'=5120 }
    $am = @{ AllowedHosts='localhost;127.0.0.1'; Logging=@{ LogLevel=@{ Default='Warning' } }; Monergy=@{ ExecutionZone='LOCAL'; AccessManagement=@{ Adapter='postgres-reference'; TrustedContext='customer-identity-reference'; CustomerIdentityUrl='http://127.0.0.1:5101/'; CustomerIdentityToken=$state.tokens.context; IdentityProvisioningToken=$state.tokens.provisioning; MembershipToken=$state.tokens.membership; TenantDatabases=@{} } } }
    foreach ($db in $state.databases | Where-Object service -eq 'am') { $am.Monergy.AccessManagement.TenantDatabases[$db.tenant] = Connection $db 'runtime' }
    if ($onboarding) {
        $am.Monergy.DynamicTenantBindings=@{ Enabled='true'; Url='http://127.0.0.1:5121/'; Tokens=@{ 'access-management'=$state.tokens.tenantBindingAccessManagement } }
        $am.Monergy.AccessManagement.CustomerRelationships=$true
        $am.Monergy.AccessManagement.CustomerContextToken=$state.tokens.customerContext
        $am.Monergy.AccessManagement.ConsentUrl='http://127.0.0.1:5110/'
        $am.Monergy.AccessManagement.ConsentToken=$state.tokens.consent
    }
    if ($EnableCustomerRegistration) { $am.Monergy.AccessManagement.CustomerEnrollmentToken=$state.tokens.customerEnrollment }
    Set-AssistantOwnerConfiguration 'access-management' $am
    Save-Json 'access-management.json' $am
    foreach ($service in $ports.Keys) {
        $config = @{ AllowedHosts='localhost;127.0.0.1'; Logging=@{ LogLevel=@{ Default='Warning' } }; Monergy=@{ ExecutionZone='LOCAL'; TenantAccess=@{ AccessManagementUrl='http://127.0.0.1:5088/' }; TenantBoundary=@{ Enabled='true'; ProbeUrl="http://127.0.0.1:$($ports[$service])/"; CustomerTenants=@{ 'reference-customer'='T001'; 'other-customer'='T002'; C001='T001'; C002='T002' } } } }
        if ($onboarding) { $config.Monergy.TenantBoundary.CustomerRelationships='true' }
        if ($onboarding -and $service -in @('customer-identity','audit','consent','application-case')) {
            $bindingToken = switch ($service) {
                'customer-identity' { $state.tokens.tenantBindingCustomerIdentity }
                'audit' { $state.tokens.tenantBindingAudit }
                'consent' { $state.tokens.tenantBindingConsent }
                'application-case' { $state.tokens.tenantBindingApplicationCase }
            }
            $config.Monergy.DynamicTenantBindings=@{ Enabled='true'; Url='http://127.0.0.1:5121/'; Tokens=@{ $service=$bindingToken } }
        }
        if ($service -in @('customer-identity','audit') -or ($onboarding -and $service -eq 'consent')) {
            $integration = @{ Enabled='true'; AccessManagementUrl='http://127.0.0.1:5088/' }
            if ($onboarding -and $service -in @('customer-identity','consent')) {
                $integration.CustomerRelationships='true'; $integration.CustomerContextToken=$state.tokens.customerContext
                $integration.CustomerIdentityUrl='http://127.0.0.1:5101/'; $integration.CustomerIdentityToken=$state.tokens.context
                $integration.MembershipToken=$state.tokens.membership; $integration.ConsentToken=$state.tokens.consent
                $integration.RecipientLabelToken=$state.tokens.recipientLabel
            }
            if ($service -eq 'customer-identity') {
                $integration.MembershipToken=$state.tokens.membership; $integration.CustomerIdentityToken=$state.tokens.context
                $integration.IdentityProvisioningToken=$state.tokens.provisioning; $integration.CustomerIdentityEventToken=$state.tokens.identityEvent
                $integration.Identities=$state.identities; $integration.CustomerIdentityDatabases=@{}
                $integration.CustomerResources=@(
                    @{ TenantId='T001'; ResourceId='reference-customer'; DisplayName='Reference Customer'; SecondaryLabel='Primary UAT customer' },
                    @{ TenantId='T001'; ResourceId='C001'; DisplayName='Sample Customer One'; SecondaryLabel='Additional UAT customer' },
                    @{ TenantId='T002'; ResourceId='other-customer'; DisplayName='Other Customer'; SecondaryLabel='Primary UAT customer' },
                    @{ TenantId='T002'; ResourceId='C002'; DisplayName='Sample Customer Two'; SecondaryLabel='Additional UAT customer' }
                )
                foreach ($db in $state.databases | Where-Object service -eq $service) { $integration.CustomerIdentityDatabases[$db.tenant] = Connection $db 'runtime' }
                $config.Monergy.CustomerPan = @{ Enabled=[bool]$EnableCustomerPan }
                if ($EnableCustomerPan) {
                    $config.Monergy.CustomerPan.CurrentKeyId = 'local-v1'
                    $config.Monergy.CustomerPan.Keys = @{ 'local-v1'=(Convert-HexToBase64 ([string]$state.tokens.panProtection)) }
                }
                $config.Monergy.CustomerWorkspaceSetup = @{ Required=[bool]$RequireCustomerSetup }
                $config.Monergy.BasicKyc = @{ EvidenceBaseUrl='http://127.0.0.1:5111/'; Tenants=$kycTenants }
                if (-not [string]::IsNullOrWhiteSpace($AccountAgreementFile)) {
                    $publicationFile = Get-Item -LiteralPath $AccountAgreementFile -ErrorAction Stop
                    if ($publicationFile.PSIsContainer -or $publicationFile.Length -gt 1048576) { throw 'Invalid account-agreement publication file.' }
                    $publicationText = Get-Content -LiteralPath $publicationFile.FullName -Raw -Encoding utf8
                    $publication = $publicationText | ConvertFrom-Json
                    if ($null -eq $publication -or @($publication.PSObject.Properties.Name).Count -ne 1 -or
                        $publication.PSObject.Properties.Name -notcontains 'Publications') { throw 'Account agreements require a Publications object.' }
                    # ConvertFrom-Json materializes ISO timestamps as local DateTime values
                    # on PowerShell 7. Preserve the operator's exact UTC publication text so
                    # the owner does not receive a host-time-zone-shifted configuration.
                    $publicationEntries = if ($publication.Publications -is [array]) {
                        @($publication.Publications)
                    } else {
                        @($publication.Publications.PSObject.Properties | ForEach-Object Value)
                    }
                    $publishedAtMatches = @([regex]::Matches($publicationText, '"PublishedAt"\s*:\s*"(?<value>[^"\\]+)"'))
                    if (@($publicationEntries).Count -ne $publishedAtMatches.Count) { throw 'Each account-agreement publication requires one PublishedAt value.' }
                    for ($publicationIndex = 0; $publicationIndex -lt @($publicationEntries).Count; $publicationIndex++) {
                        $publishedAtText = $publishedAtMatches[$publicationIndex].Groups['value'].Value
                        $publishedAt = [DateTimeOffset]::MinValue
                        if (-not [DateTimeOffset]::TryParseExact($publishedAtText, 'O', [Globalization.CultureInfo]::InvariantCulture,
                            [Globalization.DateTimeStyles]::None, [ref]$publishedAt) -or $publishedAt.Offset -ne [TimeSpan]::Zero) {
                            throw 'Account-agreement PublishedAt must be an exact UTC round-trip timestamp.'
                        }
                        $publicationEntries[$publicationIndex].PublishedAt = $publishedAtText
                    }
                    # Owner validates tenant, kinds, exact body hashes and publication
                    # revision at startup; no fabricated content or acceptance is seeded.
                    $config.Monergy.AccountAgreements = $publication
                }
                if ($EnableCustomerRegistration) { $config.Monergy.CustomerRegistration=@{ Enabled='true'; EnrollmentToken=$state.tokens.customerEnrollment } }
                if ($EnablePersonaLogin) {
                    $config.Monergy.PersonaCredentials=@{ Enabled='true' }
                    if ($EnablePersonaTesterActivation) {
                        $config.Monergy.PersonaCredentials.TesterActivation=@{
                            Enabled='true'
                            AccessSecret=(Convert-HexToBase64 ([string]$state.tokens.personaTesterAccess))
                            ChallengeSecret=(Convert-HexToBase64 ([string]$state.tokens.personaTesterChallenge))
                        }
                    }
                }
                if ($EnableEmailAccess) {
                    $smtpPort = 587
                    if ($null -ne $emailConfiguration.PSObject.Properties['SmtpPort'] -and -not [string]::IsNullOrWhiteSpace([string]$emailConfiguration.SmtpPort)) { $smtpPort = [int]$emailConfiguration.SmtpPort }
                    $config.Monergy.CustomerEmailAccess = @{
                        Enabled='true'; SmtpHost=$emailConfiguration.SmtpHost; SmtpPort=$smtpPort
                        SmtpUser=$emailConfiguration.SmtpUser; SmtpPassword=$emailConfiguration.SmtpPassword
                        From=$emailConfiguration.From; Secret=(Convert-HexToBase64 ([string]$state.tokens.emailAccess))
                    }
                }
            } elseif ($service -eq 'consent') {
                $integration.ConsentDatabases=@{}
                foreach ($db in $state.databases | Where-Object service -eq 'consent') { $integration.ConsentDatabases[$db.tenant] = Connection $db 'runtime' }
            } else {
                $integration.AuditEventToken=$state.tokens.auditEvent; $integration.JobAuditEventToken=$state.tokens.jobAuditEvent; $integration.FinancialAuditEventToken=$state.tokens.financialAuditEvent; $integration.ProductAuditEventToken=$state.tokens.productAuditEvent; $integration.AuditDatabases=@{}
                foreach ($db in $state.databases | Where-Object service -eq $service) { $integration.AuditDatabases[$db.tenant] = Connection $db 'runtime' }
            }
            $config.Monergy.AccessIntegration=$integration
        } elseif ($service -in @('evidence','document-intelligence','financial-profile','financial-rules','search-retrieval','reporting','integration-gateway','job-management')) {
            $config.Monergy.ReferenceAdapters='true'
            if ($onboarding -and $service -eq 'integration-gateway') {
                $config.Monergy.ReferenceAdapters='false'
                $config.Monergy.AccessIntegration=@{ Enabled='true'; CustomerRelationships='true';
                    AccessManagementUrl='http://127.0.0.1:5088/'; CustomerIdentityUrl='http://127.0.0.1:5101/';
                    CustomerIdentityToken=$state.tokens.context; CustomerContextToken=$state.tokens.customerContext; MembershipToken=$state.tokens.membership }
                $config.Monergy.GoogleDrive=@{ Enabled='true'; StoreDirectory='/var/lib/monergy-drive/connections';
                    EncryptionKey=(Convert-HexToBase64 ([string]$state.tokens.googleDriveProtection));
                    EvidenceUrl='http://127.0.0.1:5111/'; EvidenceToken=$state.tokens.evidenceIntake; Tenants=$googleDriveTenants }
                $config.Monergy.OneDrive=@{ Enabled='true'; StoreDirectory='/var/lib/monergy-drive/onedrive-connections';
                    EncryptionKey=(Convert-HexToBase64 ([string]$state.tokens.oneDriveProtection));
                    EvidenceUrl='http://127.0.0.1:5111/'; EvidenceToken=$state.tokens.evidenceIntake; Tenants=$oneDriveTenants }
            }
            if ($onboarding -and $service -eq 'evidence') {
                $config.Monergy.OnboardingFixtures='true'
                if ($null -ne $evidencePersistence) {
                    $config.Monergy.ReferenceAdapters='false'
                    $config.Monergy.OnboardingFixtures='false'
                    $config.Monergy.Persistence=@{ Provider='POSTGRESQL_S3'; Evidence=$evidencePersistence }
                }
                $config.Monergy.ProductIntake=@{ Enabled='true'; EvidenceToken=$state.tokens.evidenceIntake; ProcessingToken=$state.tokens.evidenceProcessing; ClamdPort=3310 }
            } elseif ($onboarding -and $service -eq 'document-intelligence') {
                if ($null -ne $classificationConfiguration) { $config.Monergy.Classification=$classificationConfiguration }
                $config.Monergy.DocumentProcessing=@{
                    EvidenceUrl='http://127.0.0.1:5111/'; EvidenceToken=$state.tokens.evidenceProcessing
                    ControlToken=$state.tokens.documentControl
                    OcrExecutable='/opt/monergy-ocr/tesseract'; OcrDataDirectory='/opt/monergy-ocr/tessdata'; OcrLibraryDirectory='/opt/monergy-ocr/lib'
                    PdfInfoExecutable='/opt/monergy-ocr/pdfinfo'; PdfRenderExecutable='/opt/monergy-ocr/pdftoppm'
                }
            } elseif ($onboarding -and $service -eq 'financial-profile') {
                if ($null -ne $financialPersistence) {
                    $config.Monergy.ReferenceAdapters='false'
                    $config.Monergy.Persistence=@{ Provider='POSTGRESQL_S3'; FinancialProfile=@{ RuntimeConnection=[string]$financialPersistence.RuntimeConnection } }
                }
                $config.Monergy.AuditDelivery=@{
                    Enabled='true'; Url='http://127.0.0.1:5102/'; Token=$state.tokens.financialAuditEvent
                }
            } elseif ($onboarding -and $service -eq 'financial-rules') {
                if ($null -ne $financialRulesPersistence) {
                    $config.Monergy.ReferenceAdapters='false'
                    $config.Monergy.Persistence=@{ Provider='POSTGRESQL_S3'; FinancialRules=@{ RuntimeConnection=[string]$financialRulesPersistence.RuntimeConnection } }
                }
                $config.Monergy.NetWorth=@{ Enabled='true'; FinancialProfileUrl='http://127.0.0.1:5113/'; RuleVersion='1.0.0'; Formula='TOTAL_ASSETS_MINUS_TOTAL_LIABILITIES' }
                $config.Monergy.MonthlyCashflow=@{ Enabled='true'; FinancialProfileUrl='http://127.0.0.1:5113/'; RuleVersion='1.0.0' }
            } elseif ($onboarding -and $service -eq 'reporting') {
                $config.Monergy.ProductReporting=@{
                    Enabled='true'; FinancialProfileUrl='http://127.0.0.1:5113/'
                    FinancialRulesUrl='http://127.0.0.1:5114/'
                }
                $config.Monergy.ReportGeneration=@{
                    Enabled='true'; JobManagementUrl='http://127.0.0.1:5118/'
                    JobManagementToken=$state.tokens.jobControl; ControlToken=$state.tokens.reportJobControl
                }
            } elseif ($onboarding -and $service -eq 'search-retrieval') {
                $config.Monergy.ProductSearch=@{
                    Enabled='true'; EvidenceUrl='http://127.0.0.1:5111/'
                    FinancialProfileUrl='http://127.0.0.1:5113/'
                }
            } elseif ($onboarding -and $service -eq 'job-management') {
                if ($null -ne $jobManagementPersistence) {
                    $config.Monergy.ReferenceAdapters='false'
                    $config.Monergy.Persistence=@{ Provider='POSTGRESQL_S3'; JobManagement=@{ RuntimeConnection=[string]$jobManagementPersistence.RuntimeConnection } }
                }
                $config.Monergy.DocumentProcessing=@{
                    Enabled='true'; DocumentIntelligenceUrl='http://127.0.0.1:5112/'
                    DocumentIntelligenceToken=$state.tokens.documentControl; ControlToken=$state.tokens.jobControl
                }
                $config.Monergy.ReportGeneration=@{
                    Enabled='true'; ReportingUrl='http://127.0.0.1:5116/'
                    ReportingToken=$state.tokens.reportJobControl; ControlToken=$state.tokens.jobControl
                }
                $config.Monergy.AuditDelivery=@{
                    Enabled='true'; Url='http://127.0.0.1:5102/'; Token=$state.tokens.jobAuditEvent
                }
            }
        }
        if ($onboarding -and $service -eq 'integration-gateway') {
            $config.Monergy.AiModel=@{ Enabled='true'; InternalToken=$state.tokens.aiModelInternal; Tenants=$aiModelTenants }
        }
        if ($onboarding -and $service -in @('customer-identity','integration-gateway')) {
            $config.Monergy.GovernedProviders=@{
                # All runtime services share the workspace network namespace.
                # Keep this security-sensitive owner call on the actual loopback
                # listener; platform.localhost is the separate browser entry host.
                Enabled='true'; Url='http://127.0.0.1:4173/'
                Token=(Convert-HexToBase64 ([string]$state.tokens.platformIntegrationRuntime))
            }
        }
        if ($onboarding -and $service -eq 'ai-intelligence') {
            $config.Monergy.AccessIntegration=@{ Enabled='true'; CustomerRelationships='true';
                AccessManagementUrl='http://127.0.0.1:5088/'; CustomerIdentityUrl='http://127.0.0.1:5101/';
                CustomerIdentityToken=$state.tokens.context; CustomerContextToken=$state.tokens.customerContext; MembershipToken=$state.tokens.membership }
            $config.Monergy.FinancialQa=@{ Enabled='true'; DocumentIntelligenceUrl='http://127.0.0.1:5112/'; FinancialRulesUrl='http://127.0.0.1:5114/'; IntegrationGatewayUrl='http://127.0.0.1:5117/';
                FinancialProfileUrl='http://127.0.0.1:5113/'; EvidenceUrl='http://127.0.0.1:5111/'; SearchRetrievalUrl='http://127.0.0.1:5115/';
                InternalToken=$state.tokens.aiModelInternal; StoreDirectory='/var/lib/monergy-drive/financial-qa';
                EncryptionKey=(Convert-HexToBase64 ([string]$state.tokens.financialQaProtection)) }
        }
        if ($service -eq 'application-case') {
            $config.Monergy.ReferenceAdapters=$(if ($onboarding) { 'false' } else { 'true' })
            if ($onboarding) {
                # A retained default profile does not have customer relationship tokens.
                $config.Monergy.AccessIntegration=@{ Enabled='true'; CustomerRelationships='true';
                    AccessManagementUrl='http://127.0.0.1:5088/'; CustomerIdentityUrl='http://127.0.0.1:5101/';
                    CustomerIdentityToken=$state.tokens.context; CustomerContextToken=$state.tokens.customerContext; MembershipToken=$state.tokens.membership }
                $config.Monergy.ApplicationCase=@{ ConsentUrl='http://127.0.0.1:5110/'; ConsentToken=$state.tokens.consent }
                $connections=@{}
                foreach ($db in $state.databases | Where-Object service -eq 'application-case') {
                    $connections[$db.tenant]=Connection $db 'runtime'
                }
                $config.Monergy.Persistence=@{ Provider='POSTGRESQL_S3'; ApplicationCase=@{ RuntimeConnections=$connections } }
            }
        }
        Set-AssistantOwnerConfiguration $service $config
        Save-Json "$service.json" $config
    }
    foreach ($tenantId in @('T001','T002')) {
        $delivery = @{}
        $database = $state.databases | Where-Object { $_.service -eq 'am' -and $_.tenant -eq $tenantId }
        $delivery["MONERGY_AM_${tenantId}_DELIVERY"] = Connection $database 'delivery'
        foreach ($destination in @('AUTHORIZATION','SESSIONS','AUDIT')) {
            $audit = $destination -eq 'AUDIT'
            $delivery["MONERGY_AM_REFERENCE_${destination}_URL"] = $(if ($audit) { 'http://127.0.0.1:5102/' } else { 'http://127.0.0.1:5101/' })
            $delivery["MONERGY_AM_REFERENCE_${destination}_TOKEN"] = $(if ($audit) { $state.tokens.auditEvent } else { $state.tokens.identityEvent })
        }
        Save-Json "delivery-$tenantId.json" $delivery
    }
    $workspace = @{ AllowedHosts='*.localhost;localhost;127.0.0.1'; Logging=@{ LogLevel=@{ Default='Warning' } }; Monergy=@{ ExecutionZone='LOCAL'; TenantAccess=@{ AccessManagementUrl='http://127.0.0.1:5088/' }; Onboarding=@{ Enabled=$onboarding; RegistryPath='/var/lib/monergy-onboarding/registry.json'; SetupPath='/var/lib/monergy-onboarding/setup.json'; LifecycleAuditPath='/var/lib/monergy-onboarding/tenant-lifecycle-audit.json' }; PlatformAdministration=@{ AccessKey=$state.platformAuthority.token; TesterCredential=$state.platformAuthority.token; AdministratorEmail='a950.platform@example.test'; OperationsPath='/var/lib/monergy-onboarding/platform-operations.json'; CredentialsPath='/var/lib/monergy-onboarding/platform-credentials.json'; IntegrationsPath='/var/lib/monergy-onboarding/integration-configuration.json'; SecretsPath='/var/lib/monergy-onboarding/integration-secrets.json'; SecretProtectionKey=(Convert-HexToBase64 ([string]$state.tokens.platformIntegrationProtection)); RuntimeToken=(Convert-HexToBase64 ([string]$state.tokens.platformIntegrationRuntime)) } } }
    if ($onboarding) {
        $workspace.Monergy.TenantProvisioning=@{ Url='http://127.0.0.1:5121/'; Token=$state.tokens.tenantProvisioning }
        $workspace.Monergy.DsaDelegation=@{ ApplicationCaseUrl='http://127.0.0.1:5120/'; ConsentUrl='http://127.0.0.1:5110/' }
        if ($EnablePersonaTesterActivation) {
            $workspace.Monergy.PlatformAdministration.PersonaTesterCredential=(Convert-HexToBase64 ([string]$state.tokens.personaTesterAccess))
        }
        $workspace.Monergy.PlatformAdministration.CustomerIdentityUrl='http://127.0.0.1:5101/'
        $workspace.Monergy.PlatformAdministration.IdentityOwnerToken=$state.tokens.provisioning
        $workspace.Monergy.AccessIntegration=@{
            Enabled='true'; CustomerRelationships='true'; AccessManagementUrl='http://127.0.0.1:5088/'
            CustomerIdentityUrl='http://127.0.0.1:5101/'; CustomerContextToken=$state.tokens.customerContext
            CustomerIdentityToken=$state.tokens.context; MembershipToken=$state.tokens.membership
        }
        $workspace.Monergy.ProductAudit=@{ Enabled='true'; Url='http://127.0.0.1:5102/'; Token=$state.tokens.productAuditEvent }
        $workspace.Monergy.Product=@{
            Enabled='true'; EvidenceUrl='http://127.0.0.1:5111/'; EvidenceToken=$state.tokens.evidenceIntake
            JobManagementUrl='http://127.0.0.1:5118/'; JobManagementToken=$state.tokens.jobControl
            FinancialProfileUrl='http://127.0.0.1:5113/'
            FinancialRulesUrl='http://127.0.0.1:5114/'
            SearchRetrievalUrl='http://127.0.0.1:5115/'
            ReportingUrl='http://127.0.0.1:5116/'
        }
    }
    Set-AssistantOwnerConfiguration 'workspace' $workspace
    Save-Json 'workspace.json' $workspace
    if ($onboarding) {
        $owner = @{ AllowedHosts='localhost;127.0.0.1'; Logging=@{ LogLevel=@{ Default='Warning' } }; Monergy=@{
            ExecutionZone='LOCAL'; TenantProvisioning=@{
                Token=$state.tokens.tenantProvisioning
                ClusterConnection="Host=postgres;Database=postgres;Username=postgres;Password=$($state.postgresPassword);Timeout=10;Include Error Detail=false"
                StatePath='/var/lib/monergy-onboarding/tenant-provisioning-state.json'
                BindingSecretsPath='/var/lib/monergy-onboarding/tenant-binding-secrets.json'
                BindingProtectionKey=(Convert-HexToBase64 ([string]$state.tokens.tenantBindingProtection))
                CustomerIdentityUrl='http://127.0.0.1:5101/'
                CustomerIdentityToken=$state.tokens.provisioning
                BindingTokens=@{
                    'access-management'=$state.tokens.tenantBindingAccessManagement
                    'customer-identity'=$state.tokens.tenantBindingCustomerIdentity
                    audit=$state.tokens.tenantBindingAudit
                    consent=$state.tokens.tenantBindingConsent
                    'application-case'=$state.tokens.tenantBindingApplicationCase
                }
            }
        } }
        Save-Json 'tenant-provisioning.json' $owner
    } else {
        # Compose validates declared file secrets even for disabled service profiles.
        Save-Json 'tenant-provisioning.json' @{ Monergy=@{ ExecutionZone='LOCAL'; TenantProvisioning=@{ Enabled='false' } } }
    }
    $runtimeUid = if ($windows) { '1654' } else { (& id -u).Trim() }
    $path = $folder.Replace('\','/')
    $composeEnvironment = "UAT_CONFIG_ROOT='$path'`nUAT_PORT=$($state.port)`nUAT_UID=$runtimeUid`n"
    if ($null -ne $state.PSObject.Properties['assistant']) {
        if ($state.assistant.enabled) {
            $assistantIdentity = Get-AssistantRuntimeIdentity
            $composeEnvironment += "UAT_ASSISTANT_UID=$($assistantIdentity.uid)`nUAT_ASSISTANT_GID=$($assistantIdentity.gid)`n"
        }
        $expertPath = [string]$state.assistant.systemExpertRoot
        if ($expertPath.Contains("'") -or $expertPath.Contains("`n") -or $expertPath.Contains("`r")) { throw 'Unsupported Expert source path for Compose environment.' }
        $composeEnvironment += "UAT_SYSTEM_EXPERT_ROOT='$($expertPath.Replace('\','/'))'`n"
    }
    Save-Text 'compose.env' $composeEnvironment
    Protect-Files
}
if ($Action -eq 'Prepare') { Write-Host "Local profile prepared. Credentials: -Action Credentials -Tenant T001 -Actor A900"; return }
if ($Action -eq 'Stop') { Compose @('down','--remove-orphans'); Write-Host 'Stopped. Tenant databases and credentials retained.'; return }
if ($Action -eq 'Status') { Compose @('ps','--all'); if ($null -ne $state.PSObject.Properties['assistant']) { Write-Host 'Knowledge Runtime is optional infrastructure, separate from the 14-service business topology. Review its container health independently.' }; return }
if ($Action -eq 'Welcome' -and $Actor -eq 'A950') {
    # Password activation only needs the platform endpoint; never wait on
    # unrelated service readiness or enter the 14-service health polling loop.
    $platformUrl = "http://platform.localhost:$($state.port)"
    $request = @{ email='a950.platform@example.test' } | ConvertTo-Json -Compress
    $headers = @{ Host="platform.localhost:$($state.port)"; 'X-Monergy-Platform-Tester'=[string]$state.platformAuthority.token }
    try {
        $welcome = Invoke-RestMethod "http://127.0.0.1:$($state.port)/platform-api/local/v1/credentials/tester/welcome-link" -Method Post -ContentType 'application/json' -Headers $headers -Body $request -TimeoutSec 15
    } catch {
        throw 'Platform welcome endpoint unavailable or rejected activation. No credentials were changed by the launcher.'
    }
    if ($welcome.welcomePath -isnot [string] -or $welcome.welcomePath -notmatch '^/platform\?ticket=[0-9a-f]{64}$') {
        throw 'The Platform credential owner did not return a valid protected welcome path.'
    }
    $target = $platformUrl + $welcome.welcomePath
    if ($windows) { Start-Process $target }
    else { & xdg-open $target | Out-Null }
    Write-Host 'Opened the single-use Platform Administrator welcome page. The tester authorization and activation ticket were not printed.'
    return
}
if ($Action -eq 'Start') {
    $os = & docker info --format '{{.OSType}}'
    if ($LASTEXITCODE -ne 0 -or $os -ne 'linux') { throw 'Start Docker Desktop with Linux containers, then retry.' }
    Compose @('config','--quiet')
    Compose @('up','-d','--build','--remove-orphans')
}
$url = "http://127.0.0.1:$($state.port)"
$ready = $false
for ($attempt=0; $attempt -lt 90; $attempt++) {
    try { $response = Invoke-WebRequest "$url/health/ready" -UseBasicParsing -TimeoutSec 5; if ($response.StatusCode -eq 200) { $ready=$true; break } } catch { }
    Start-Sleep -Seconds 2
}
if (-not $ready) { Compose @('ps','--all'); throw 'UAT readiness timed out. Inspect docker compose service logs using this profile; do not share credentials.' }
if ($Action -eq 'Verify' -and $null -ne $state.PSObject.Properties['assistant'] -and $state.assistant.enabled) {
    # Separately reported opt-in infrastructure; never amend business readiness totals.
    Compose @('exec','-T','knowledge-runtime','node','-e',"fetch('http://127.0.0.1:5122/health/ready',{signal:AbortSignal.timeout(3000)}).then(r=>{console.log(r.ok?'Assistant knowledge: ready':'Assistant knowledge: unavailable');process.exit(r.ok?0:1)}).catch(()=>{console.log('Assistant knowledge: unavailable');process.exit(1)})")
}
# Fixture membership is created through AM once per bootstrap revision; subsequent
# starts preserve operator changes. The revisioned marker repairs retained profiles
# whose older marker exists while one or more advertised local identities are absent.
$memberBootstrapMarker = Join-Path $folder 'reference-members-v6-initialized'
if ($Action -eq 'Start' -and -not (Test-Path $memberBootstrapMarker)) {
    foreach ($tenantId in @('T001','T002')) {
        $url = "http://127.0.0.1:$($state.port)"
        $hostHeader = "$($tenantId.ToLowerInvariant()).localhost:$($state.port)"
        $identity = $state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A900' }
        $session = Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader; 'X-Monergy-Reference-Authentication'=$identity.token } -Body (@{tenantId=$tenantId}|ConvertTo-Json) -TimeoutSec 15
        try {
            $headers = @{ Host=$hostHeader; 'X-Monergy-Tenant'=$tenantId; 'X-Monergy-Session'=$session.authenticationContextId }
            $memberActors = @('A100','A300','A400','A500','A600','A700','A800','A850')
            if ($onboarding) { $memberActors += 'A200' }
            foreach ($actorId in $memberActors) {
                $members = Invoke-RestMethod "$url/access-api/v1/administration/members?limit=100" -Headers $headers -TimeoutSec 15
                if (-not @($members.items | Where-Object actorId -eq $actorId).Count) {
                    Invoke-RestMethod "$url/access-api/v1/administration/members" -Method Post -ContentType 'application/json' -Headers $headers -Body (@{expectedPolicyVersion=$members.policyVersion;actorId=$actorId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
                }
            }
            $members = Invoke-RestMethod "$url/access-api/v1/administration/members?limit=100" -Headers $headers -TimeoutSec 15
            foreach ($actorId in $memberActors) {
                if (-not @($members.items | Where-Object actorId -eq $actorId).Count) {
                    throw "Local reference membership reconciliation failed for $tenantId/$actorId."
                }
            }
        } finally {
            Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions/revoke" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader } -Body (@{tenantId=$tenantId;authenticationContextId=$session.authenticationContextId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
        }
    }
    Save-Text 'reference-members-v6-initialized' $state.instanceId
    Protect-Files
}
if ($Action -eq 'Start' -and $onboarding -and -not (Test-Path (Join-Path $folder 'p3-case-policy-initialized'))) {
    foreach ($tenantId in @('T001','T002')) {
        $url = "http://127.0.0.1:$($state.port)"
        $hostHeader = "$($tenantId.ToLowerInvariant()).localhost:$($state.port)"
        $identity = $state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A900' }
        $session = Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader; 'X-Monergy-Reference-Authentication'=$identity.token } -Body (@{tenantId=$tenantId}|ConvertTo-Json) -TimeoutSec 15
        try {
            $headers = @{ Host=$hostHeader; 'X-Monergy-Tenant'=$tenantId; 'X-Monergy-Session'=$session.authenticationContextId }
            $pack = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($pack.installedVersion -notin @('2.0','2.1','2.2','2.3','2.4','2.5','2.6','2.7','2.8','2.9','2.10','2.11','2.12')) {
                throw 'The Access Management owner has not confirmed a supported Default Access Pack.'
            }

            $roles = Invoke-RestMethod "$url/access-api/v1/administration/roles?limit=100" -Headers $headers -TimeoutSec 15
            $customerRole = $roles.items | Where-Object code -eq 'customer'
            $advisorRole = $roles.items | Where-Object code -eq 'financial-advisor'
            $dsaRole = $roles.items | Where-Object code -eq 'dsa-case-manager'
            if ($null -eq $customerRole -or $null -eq $advisorRole -or $null -eq $dsaRole) { throw 'The owner-confirmed Default Access Pack role set is incomplete.' }

            foreach ($binding in @(@{ actor='A100'; role=$customerRole.id },@{ actor='A200'; role=$customerRole.id },@{ actor='A300'; role=$advisorRole.id },@{ actor='A400'; role=$dsaRole.id })) {
                $members = Invoke-RestMethod "$url/access-api/v1/administration/members?limit=100" -Headers $headers -TimeoutSec 15
                $member = $members.items | Where-Object actorId -eq $binding.actor
                if ($null -ne $member -and $null -eq $member.businessRoleId) {
                    Invoke-RestMethod "$url/access-api/v1/administration/members/$($binding.actor)" -Method Put -ContentType 'application/json' -Headers $headers -Body (@{expectedPolicyVersion=$members.policyVersion;businessRoleId=$binding.role;active=$true;tenantAdmin=$false}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
                }
            }
        } finally {
            Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions/revoke" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader } -Body (@{tenantId=$tenantId;authenticationContextId=$session.authenticationContextId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
        }
    }
    Save-Text 'p3-case-policy-initialized' $state.instanceId
    Protect-Files
}
if ($Action -eq 'Start' -and $onboarding -and -not (Test-Path (Join-Path $folder 'p3-advisor-policy-2-7-initialized'))) {
    foreach ($tenantId in @('T001','T002')) {
        $url = "http://127.0.0.1:$($state.port)"
        $hostHeader = "$($tenantId.ToLowerInvariant()).localhost:$($state.port)"
        $identity = $state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A900' }
        $session = Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader; 'X-Monergy-Reference-Authentication'=$identity.token } -Body (@{tenantId=$tenantId}|ConvertTo-Json) -TimeoutSec 15
        try {
            $headers = @{ Host=$hostHeader; 'X-Monergy-Tenant'=$tenantId; 'X-Monergy-Session'=$session.authenticationContextId }
            $pack = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($pack.installedVersion -notin @('2.7','2.8','2.9','2.10','2.11','2.12')) {
                $plan = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/plan" -Headers $headers -TimeoutSec 15
                if ($plan.targetVersion -ne '2.12' -or $plan.alreadyInstalled -or @($plan.conflicts).Count -ne 0) {
                    throw "The current Default Access Pack cannot be adopted safely for $tenantId."
                }
                $adoption = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/adopt" -Method Post -ContentType 'application/json' -Headers $headers -Body (@{
                    expectedPolicyVersion=$plan.policyVersion
                    operationId='p3-advisor-policy-2-7'
                    planHash=$plan.planHash
                }|ConvertTo-Json) -TimeoutSec 30
                if ($adoption.packVersion -ne '2.12') { throw "Default Access Pack adoption returned an unexpected version for $tenantId." }
            }
            $confirmed = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($confirmed.installedVersion -notin @('2.7','2.8','2.9','2.10','2.11','2.12') -or $confirmed.installedIdentity -ne "monergy-default-access-pack/$($confirmed.installedVersion)") {
                throw "Advisor-capable Default Access Pack readback failed for $tenantId."
            }
        } finally {
            Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions/revoke" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader } -Body (@{tenantId=$tenantId;authenticationContextId=$session.authenticationContextId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
        }
    }
    Save-Text 'p3-advisor-policy-2-7-initialized' $state.instanceId
    Protect-Files
}
if ($Action -eq 'Start' -and $onboarding -and -not (Test-Path (Join-Path $folder 'p3-lender-policy-2-8-initialized'))) {
    foreach ($tenantId in @('T001','T002')) {
        $url = "http://127.0.0.1:$($state.port)"
        $hostHeader = "$($tenantId.ToLowerInvariant()).localhost:$($state.port)"
        $identity = $state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A900' }
        $session = Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader; 'X-Monergy-Reference-Authentication'=$identity.token } -Body (@{tenantId=$tenantId}|ConvertTo-Json) -TimeoutSec 15
        try {
            $headers = @{ Host=$hostHeader; 'X-Monergy-Tenant'=$tenantId; 'X-Monergy-Session'=$session.authenticationContextId }
            $pack = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($pack.installedVersion -notin @('2.8','2.9','2.10','2.11','2.12')) {
                $plan = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/plan" -Headers $headers -TimeoutSec 15
                if ($plan.targetVersion -ne '2.12' -or $plan.alreadyInstalled -or @($plan.conflicts).Count -ne 0) {
                    throw "The current Default Access Pack cannot be adopted safely for $tenantId."
                }
                $adoption = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/adopt" -Method Post -ContentType 'application/json' -Headers $headers -Body (@{
                    expectedPolicyVersion=$plan.policyVersion
                    operationId='p3-lender-policy-2-8'
                    planHash=$plan.planHash
                }|ConvertTo-Json) -TimeoutSec 30
                if ($adoption.packVersion -ne '2.12') { throw "Default Access Pack adoption returned an unexpected version for $tenantId." }
            }
            $confirmed = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($confirmed.installedVersion -notin @('2.8','2.9','2.10','2.11','2.12') -or $confirmed.installedIdentity -ne "monergy-default-access-pack/$($confirmed.installedVersion)") {
                throw "Lender-capable Default Access Pack readback failed for $tenantId."
            }
            $roles = Invoke-RestMethod "$url/access-api/v1/administration/roles?limit=100" -Headers $headers -TimeoutSec 15
            $lenderRole = $roles.items | Where-Object code -eq 'lender-professional'
            if ($null -eq $lenderRole) { throw 'The lender role is missing from the owner-confirmed Default Access Pack.' }
            $members = Invoke-RestMethod "$url/access-api/v1/administration/members?limit=100" -Headers $headers -TimeoutSec 15
            $member = $members.items | Where-Object actorId -eq 'A500'
            if ($null -eq $member) { throw 'The Lender Professional membership is missing.' }
            if ($member.businessRoleId -ne $lenderRole.id) {
                Invoke-RestMethod "$url/access-api/v1/administration/members/A500" -Method Put -ContentType 'application/json' -Headers $headers -Body (@{expectedPolicyVersion=$members.policyVersion;businessRoleId=$lenderRole.id;active=$true;tenantAdmin=$false}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
            }
        } finally {
            Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions/revoke" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader } -Body (@{tenantId=$tenantId;authenticationContextId=$session.authenticationContextId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
        }
    }
    Save-Text 'p3-lender-policy-2-8-initialized' $state.instanceId
    Protect-Files
}
if ($Action -eq 'Start' -and $onboarding -and -not (Test-Path (Join-Path $folder 'p3-financial-professional-policy-2-9-initialized'))) {
    foreach ($tenantId in @('T001','T002')) {
        $url = "http://127.0.0.1:$($state.port)"
        $hostHeader = "$($tenantId.ToLowerInvariant()).localhost:$($state.port)"
        $identity = $state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A900' }
        $session = Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader; 'X-Monergy-Reference-Authentication'=$identity.token } -Body (@{tenantId=$tenantId}|ConvertTo-Json) -TimeoutSec 15
        try {
            $headers = @{ Host=$hostHeader; 'X-Monergy-Tenant'=$tenantId; 'X-Monergy-Session'=$session.authenticationContextId }
            $pack = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($pack.installedVersion -notin @('2.9','2.10','2.11','2.12')) {
                $plan = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/plan" -Headers $headers -TimeoutSec 15
                if ($plan.targetVersion -ne '2.12' -or $plan.alreadyInstalled -or @($plan.conflicts).Count -ne 0) {
                    throw "The current Default Access Pack cannot be adopted safely for $tenantId."
                }
                $adoption = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/adopt" -Method Post -ContentType 'application/json' -Headers $headers -Body (@{
                    expectedPolicyVersion=$plan.policyVersion
                    operationId='p3-financial-professional-policy-2-9'
                    planHash=$plan.planHash
                }|ConvertTo-Json) -TimeoutSec 30
                if ($adoption.packVersion -ne '2.12') { throw "Default Access Pack adoption returned an unexpected version for $tenantId." }
            }
            $confirmed = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($confirmed.installedVersion -notin @('2.9','2.10','2.11','2.12') -or $confirmed.installedIdentity -ne "monergy-default-access-pack/$($confirmed.installedVersion)") {
                throw "Financial Professional Default Access Pack readback failed for $tenantId."
            }
            $roles = Invoke-RestMethod "$url/access-api/v1/administration/roles?limit=100" -Headers $headers -TimeoutSec 15
            $professionalRole = $roles.items | Where-Object code -eq 'financial-professional'
            if ($null -eq $professionalRole) { throw 'The Financial Professional role is missing from the owner-confirmed Default Access Pack.' }
            $members = Invoke-RestMethod "$url/access-api/v1/administration/members?limit=100" -Headers $headers -TimeoutSec 15
            $member = $members.items | Where-Object actorId -eq 'A600'
            if ($null -eq $member) { throw 'The Financial Professional membership is missing.' }
            if ($member.businessRoleId -ne $professionalRole.id) {
                Invoke-RestMethod "$url/access-api/v1/administration/members/A600" -Method Put -ContentType 'application/json' -Headers $headers -Body (@{expectedPolicyVersion=$members.policyVersion;businessRoleId=$professionalRole.id;active=$true;tenantAdmin=$false}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
            }
        } finally {
            Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions/revoke" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader } -Body (@{tenantId=$tenantId;authenticationContextId=$session.authenticationContextId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
        }
    }
    Save-Text 'p3-financial-professional-policy-2-9-initialized' $state.instanceId
    Protect-Files
}
if ($Action -eq 'Start' -and $onboarding -and -not (Test-Path (Join-Path $folder 'p3-property-valuer-policy-2-10-initialized'))) {
    foreach ($tenantId in @('T001','T002')) {
        $url = "http://127.0.0.1:$($state.port)"
        $hostHeader = "$($tenantId.ToLowerInvariant()).localhost:$($state.port)"
        $identity = $state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A900' }
        $session = Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader; 'X-Monergy-Reference-Authentication'=$identity.token } -Body (@{tenantId=$tenantId}|ConvertTo-Json) -TimeoutSec 15
        try {
            $headers = @{ Host=$hostHeader; 'X-Monergy-Tenant'=$tenantId; 'X-Monergy-Session'=$session.authenticationContextId }
            $pack = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($pack.installedVersion -notin @('2.10','2.11','2.12')) {
                $plan = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/plan" -Headers $headers -TimeoutSec 15
                if ($plan.targetVersion -ne '2.12' -or $plan.alreadyInstalled -or @($plan.conflicts).Count -ne 0) {
                    throw "Default Access Pack 2.10 cannot be adopted safely for $tenantId."
                }
                $adoption = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/adopt" -Method Post -ContentType 'application/json' -Headers $headers -Body (@{
                    expectedPolicyVersion=$plan.policyVersion
                    operationId='p3-property-valuer-policy-2-10'
                    planHash=$plan.planHash
                }|ConvertTo-Json) -TimeoutSec 30
                if ($adoption.packVersion -ne '2.12') { throw "Default Access Pack adoption returned an unexpected version for $tenantId." }
            }
            $confirmed = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($confirmed.installedVersion -notin @('2.10','2.11','2.12') -or $confirmed.installedIdentity -ne "monergy-default-access-pack/$($confirmed.installedVersion)") {
                throw "Property Valuer Default Access Pack readback failed for $tenantId."
            }
            $roles = Invoke-RestMethod "$url/access-api/v1/administration/roles?limit=100" -Headers $headers -TimeoutSec 15
            $valuerRole = $roles.items | Where-Object code -eq 'property-valuer'
            if ($null -eq $valuerRole) { throw 'The Property Valuer role is missing from the owner-confirmed Default Access Pack.' }
            $members = Invoke-RestMethod "$url/access-api/v1/administration/members?limit=100" -Headers $headers -TimeoutSec 15
            $member = $members.items | Where-Object actorId -eq 'A700'
            if ($null -eq $member) { throw 'The Property Valuer membership is missing.' }
            if ($member.businessRoleId -ne $valuerRole.id) {
                Invoke-RestMethod "$url/access-api/v1/administration/members/A700" -Method Put -ContentType 'application/json' -Headers $headers -Body (@{expectedPolicyVersion=$members.policyVersion;businessRoleId=$valuerRole.id;active=$true;tenantAdmin=$false}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
            }
        } finally {
            Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions/revoke" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader } -Body (@{tenantId=$tenantId;authenticationContextId=$session.authenticationContextId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
        }
    }
    Save-Text 'p3-property-valuer-policy-2-10-initialized' $state.instanceId
    Protect-Files
}
if ($Action -eq 'Start' -and $onboarding -and -not (Test-Path (Join-Path $folder 'p3-legal-advisor-policy-2-11-initialized'))) {
    foreach ($tenantId in @('T001','T002')) {
        $url = "http://127.0.0.1:$($state.port)"
        $hostHeader = "$($tenantId.ToLowerInvariant()).localhost:$($state.port)"
        $identity = $state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A900' }
        $session = Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader; 'X-Monergy-Reference-Authentication'=$identity.token } -Body (@{tenantId=$tenantId}|ConvertTo-Json) -TimeoutSec 15
        try {
            $headers = @{ Host=$hostHeader; 'X-Monergy-Tenant'=$tenantId; 'X-Monergy-Session'=$session.authenticationContextId }
            $pack = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($pack.installedVersion -notin @('2.11','2.12')) {
                $plan = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/plan" -Headers $headers -TimeoutSec 15
                if ($plan.targetVersion -ne '2.12' -or $plan.alreadyInstalled -or @($plan.conflicts).Count -ne 0) {
                    throw "The current Default Access Pack cannot be adopted safely for $tenantId."
                }
                $adoption = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/adopt" -Method Post -ContentType 'application/json' -Headers $headers -Body (@{
                    expectedPolicyVersion=$plan.policyVersion
                    operationId='p3-legal-advisor-policy-2-11'
                    planHash=$plan.planHash
                }|ConvertTo-Json) -TimeoutSec 30
                if ($adoption.packVersion -ne '2.12') { throw "Default Access Pack adoption returned an unexpected version for $tenantId." }
            }
            $confirmed = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($confirmed.installedVersion -notin @('2.11','2.12') -or $confirmed.installedIdentity -ne "monergy-default-access-pack/$($confirmed.installedVersion)") {
                throw "Legal Advisor Default Access Pack readback failed for $tenantId."
            }
            $roles = Invoke-RestMethod "$url/access-api/v1/administration/roles?limit=100" -Headers $headers -TimeoutSec 15
            $legalRole = $roles.items | Where-Object code -eq 'legal-advisor'
            if ($null -eq $legalRole) { throw 'The Legal Advisor role is missing from the owner-confirmed Default Access Pack.' }
            $members = Invoke-RestMethod "$url/access-api/v1/administration/members?limit=100" -Headers $headers -TimeoutSec 15
            $member = $members.items | Where-Object actorId -eq 'A800'
            if ($null -eq $member) { throw 'The Legal Advisor membership is missing.' }
            if ($member.businessRoleId -ne $legalRole.id) {
                Invoke-RestMethod "$url/access-api/v1/administration/members/A800" -Method Put -ContentType 'application/json' -Headers $headers -Body (@{expectedPolicyVersion=$members.policyVersion;businessRoleId=$legalRole.id;active=$true;tenantAdmin=$false}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
            }
        } finally {
            Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions/revoke" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader } -Body (@{tenantId=$tenantId;authenticationContextId=$session.authenticationContextId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
        }
    }
    Save-Text 'p3-legal-advisor-policy-2-11-initialized' $state.instanceId
    Protect-Files
}
if ($Action -eq 'Start' -and $onboarding -and -not (Test-Path (Join-Path $folder 'p3-operations-support-policy-2-12-initialized'))) {
    foreach ($tenantId in @('T001','T002')) {
        $url = "http://127.0.0.1:$($state.port)"
        $hostHeader = "$($tenantId.ToLowerInvariant()).localhost:$($state.port)"
        $identity = $state.identities | Where-Object { $_.tenantId -eq $tenantId -and $_.actorId -eq 'A900' }
        $session = Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader; 'X-Monergy-Reference-Authentication'=$identity.token } -Body (@{tenantId=$tenantId}|ConvertTo-Json) -TimeoutSec 15
        try {
            $headers = @{ Host=$hostHeader; 'X-Monergy-Tenant'=$tenantId; 'X-Monergy-Session'=$session.authenticationContextId }
            $pack = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($pack.installedVersion -ne '2.12') {
                $plan = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/plan" -Headers $headers -TimeoutSec 15
                if ($plan.targetVersion -ne '2.12' -or $plan.alreadyInstalled -or @($plan.conflicts).Count -ne 0) {
                    throw "Default Access Pack 2.12 cannot be adopted safely for $tenantId."
                }
                $adoption = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack/adopt" -Method Post -ContentType 'application/json' -Headers $headers -Body (@{
                    expectedPolicyVersion=$plan.policyVersion
                    operationId='p3-operations-support-policy-2-12'
                    planHash=$plan.planHash
                }|ConvertTo-Json) -TimeoutSec 30
                if ($adoption.packVersion -ne '2.12') { throw "Default Access Pack adoption returned an unexpected version for $tenantId." }
            }
            $confirmed = Invoke-RestMethod "$url/access-api/v1/administration/default-access-pack" -Headers $headers -TimeoutSec 15
            if ($confirmed.installedVersion -ne '2.12' -or $confirmed.installedIdentity -ne 'monergy-default-access-pack/2.12') {
                throw "Default Access Pack 2.12 readback failed for $tenantId."
            }
            $roles = Invoke-RestMethod "$url/access-api/v1/administration/roles?limit=100" -Headers $headers -TimeoutSec 15
            $supportRole = $roles.items | Where-Object code -eq 'operations-support'
            if ($null -eq $supportRole) { throw 'The Operations Support role is missing from the owner-confirmed Default Access Pack.' }
            $members = Invoke-RestMethod "$url/access-api/v1/administration/members?limit=100" -Headers $headers -TimeoutSec 15
            $member = $members.items | Where-Object actorId -eq 'A850'
            if ($null -eq $member) { throw 'The Operations Support membership is missing.' }
            if ($member.businessRoleId -ne $supportRole.id) {
                Invoke-RestMethod "$url/access-api/v1/administration/members/A850" -Method Put -ContentType 'application/json' -Headers $headers -Body (@{expectedPolicyVersion=$members.policyVersion;businessRoleId=$supportRole.id;active=$true;tenantAdmin=$false}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
            }
        } finally {
            Invoke-RestMethod "$url/identity-api/local/v1/tenant-sessions/revoke" -Method Post -ContentType 'application/json' -Headers @{ Host=$hostHeader } -Body (@{tenantId=$tenantId;authenticationContextId=$session.authenticationContextId}|ConvertTo-Json) -TimeoutSec 15 | Out-Null
        }
    }
    Save-Text 'p3-operations-support-policy-2-12-initialized' $state.instanceId
    Protect-Files
}
$tenantUrl = "http://t001.localhost:$($state.port)"
$platformUrl = "http://platform.localhost:$($state.port)"
Write-Host "Local T001 customer workspace is ready: $tenantUrl/"
Write-Host "Local T001 access administration is ready: $tenantUrl/access"
Write-Host "Local Platform Administration is ready: $platformUrl/"
Write-Host 'Administration, identities, sessions and access audit persist across Stop/Start.'
Write-Host 'Business reference data is illustrative and may reset. Production readiness remains blocked.'
Write-Host "Show the administrator key: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Tenant T001 -Actor A900"
Write-Host "Show the protected Platform tester authorization: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Actor A950"
if ($onboarding) { Write-Host "Show the customer key: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Tenant T001 -Actor A100" }
if ($onboarding) { Write-Host "Show the DSA / Case Manager key: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Tenant T001 -Actor A400" }
if ($onboarding) { Write-Host "Show the Lender Professional key: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Tenant T001 -Actor A500" }
if ($onboarding) { Write-Host "Show the Financial Professional key: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Tenant T001 -Actor A600" }
if ($onboarding) { Write-Host "Show the Property Valuer key: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Tenant T001 -Actor A700" }
if ($onboarding) { Write-Host "Show the Legal Advisor key: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Tenant T001 -Actor A800" }
if ($onboarding) { Write-Host "Show the Operations Support key: ./build/uat/Invoke-MonergyUat.ps1 -Action Credentials -Profile $Profile -Tenant T001 -Actor A850" }
if ($Action -eq 'Welcome') {
    foreach ($name in @('personaTesterAccess','personaTesterChallenge')) {
        if ($null -eq $state.tokens.PSObject.Properties[$name] -or [string]::IsNullOrWhiteSpace([string]$state.tokens.$name)) {
            throw 'This profile does not contain protected tester activation credentials.'
        }
    }
    $email = $Actor.ToLowerInvariant() + '@example.test'
    $returnPath = switch ($Actor) { 'A900' { '/access' } 'A300' { '/advisor' } 'A400' { '/dsa' } 'A500' { '/lender' } 'A600' { '/financial-professional' } 'A700' { '/property-valuer' } 'A800' { '/legal-advisor' } 'A850' { '/operations-support' } default { '/' } }
    $request = @{ tenantId=$Tenant; email=$email; returnPath=$returnPath; requestId=[guid]::NewGuid().ToString('N') } | ConvertTo-Json -Compress
    $headers = @{ Host="$($Tenant.ToLowerInvariant()).localhost:$($state.port)"; 'X-Monergy-Tester-Activation'=(Convert-HexToBase64 ([string]$state.tokens.personaTesterAccess)) }
    $tenantUrl = "http://$($Tenant.ToLowerInvariant()).localhost:$($state.port)"
    $welcome = Invoke-RestMethod "http://127.0.0.1:$($state.port)/identity-api/local/v1/persona-credentials/tester/welcome-link" -Method Post -ContentType 'application/json' -Headers $headers -Body $request -TimeoutSec 15
    if ($welcome.welcomePath -isnot [string] -or $welcome.welcomePath -notmatch '^/welcome#tenant=[A-Za-z0-9_.:-]+&ticket=[0-9a-f]{64}&return=%2F') {
        throw 'The identity owner did not return a valid protected welcome path.'
    }
    $target = $tenantUrl + $welcome.welcomePath
    if ($windows) { Start-Process $target }
    else { & xdg-open $target | Out-Null }
    Write-Host "Opened a single-use five-minute welcome page for $Tenant/$Actor. The activation credential was not printed."
    return
}
if ($EnablePersonaTesterActivation) { Write-Host "Open an invited user's protected welcome page: ./build/uat/Invoke-MonergyUat.ps1 -Action Welcome -Profile $Profile -Tenant T001 -Actor A300" }
