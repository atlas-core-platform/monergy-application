[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$ReportPath,
    [string]$BaselinePath = (Join-Path $PSScriptRoot 'reviewed-history-findings.json'),
    [string]$RepositoryRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
    [string]$ExpectedScannerVersion = '8.30.1',
    [string]$GovernedRef
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Assert-ExactProperties {
    param([object]$Value, [string[]]$Expected, [string]$Context)
    $actual = @($Value.PSObject.Properties.Name | Sort-Object)
    $wanted = @($Expected | Sort-Object)
    if (($actual -join '|') -cne ($wanted -join '|')) {
        throw "$Context has an unexpected schema. Expected [$($wanted -join ', ')]; actual [$($actual -join ', ')]."
    }
}

function Invoke-Git {
    param([string[]]$Arguments, [string]$Failure)
    $output = & git -C $RepositoryRoot @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) { throw "$Failure Git exit code: $LASTEXITCODE." }
    return @($output)
}

if (-not (Test-Path -LiteralPath $ReportPath -PathType Leaf)) { throw 'The redacted Gitleaks history report is missing.' }
if (-not (Test-Path -LiteralPath $BaselinePath -PathType Leaf)) { throw 'The reviewed historical-finding baseline is missing.' }

$baseline = Get-Content -LiteralPath $BaselinePath -Raw | ConvertFrom-Json
Assert-ExactProperties $baseline @('schemaVersion', 'scanner', 'scannerVersion', 'governedRef', 'review', 'findings') 'Baseline'
Assert-ExactProperties $baseline.review @('status', 'authority', 'reviewedAt', 'sourceRun', 'findingCount') 'Baseline review'

if ($baseline.schemaVersion -cne '1.0.0') { throw 'Unsupported reviewed-finding baseline schema.' }
if ($baseline.scanner -cne 'gitleaks') { throw 'The reviewed-finding baseline is for a different scanner.' }
if ($baseline.scannerVersion -cne $ExpectedScannerVersion) { throw 'The reviewed-finding baseline scanner version does not match the pinned scanner.' }
if ($baseline.review.status -cne 'APPROVED_LOCAL_SECURITY_REVIEW') { throw 'The reviewed-finding baseline has not received the required security review.' }
if ($baseline.review.authority -cne 'MONERGY-ISSUE-283') { throw 'The reviewed-finding baseline has an unexpected authority.' }
if ([int]$baseline.review.sourceRun -ne 193) { throw 'The reviewed-finding baseline has an unexpected source run.' }

$reviewed = @($baseline.findings)
if ($reviewed.Count -eq 0) { throw 'An empty historical baseline is invalid; delete the baseline when no reviewed findings remain.' }
if ([int]$baseline.review.findingCount -ne $reviewed.Count) { throw 'The reviewed finding count does not match the review receipt.' }

$allowedClassifications = @(
    'FALSE_POSITIVE_SYNTHETIC_NON_AUTHENTICATING_TEST_VALUE',
    'FALSE_POSITIVE_IMMUTABLE_SOURCE_IDENTITY',
    'FALSE_POSITIVE_SQL_IDENTIFIER',
    'FALSE_POSITIVE_GOVERNANCE_PROSE'
)
$seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
$refToCheck = if ([string]::IsNullOrWhiteSpace($GovernedRef)) { [string]$baseline.governedRef } else { $GovernedRef }
if ([string]::IsNullOrWhiteSpace($refToCheck)) { throw 'A governed Git ref is required.' }
Invoke-Git @('rev-parse', '--verify', "$refToCheck^{commit}") 'The governed Git ref is unavailable.' | Out-Null

foreach ($item in $reviewed) {
    Assert-ExactProperties $item @('fingerprint', 'commit', 'path', 'ruleId', 'startLine', 'endLine', 'classification', 'rationale') 'Reviewed finding'
    $commit = [string]$item.commit
    $path = ([string]$item.path).Replace('\', '/')
    $ruleId = [string]$item.ruleId
    $startLine = [int]$item.startLine
    $endLine = [int]$item.endLine
    $fingerprint = [string]$item.fingerprint

    if ($commit -cnotmatch '^[0-9a-f]{40}$') { throw 'A reviewed commit is not an exact lowercase SHA-1 identity.' }
    if ($path -cne [string]$item.path -or [IO.Path]::IsPathRooted($path) -or $path -match '(^|/)\.\.(/|$)' -or $path -match '[*?\[\]{}]') {
        throw 'A reviewed path is not an exact normalized repository-relative path.'
    }
    if ($ruleId -cnotmatch '^[a-z0-9][a-z0-9-]*$') { throw 'A reviewed rule ID is invalid.' }
    if ($startLine -lt 1 -or $endLine -lt $startLine) { throw 'A reviewed line range is invalid.' }
    if ($allowedClassifications -cnotcontains [string]$item.classification) { throw 'A reviewed classification is not permitted.' }
    if ([string]::IsNullOrWhiteSpace([string]$item.rationale) -or ([string]$item.rationale).Length -gt 240) { throw 'A reviewed rationale is missing or unbounded.' }
    $expectedFingerprint = "$commit`:$path`:$ruleId`:$startLine"
    if ($fingerprint -cne $expectedFingerprint) { throw 'A reviewed fingerprint is not the exact commit/path/rule/line identity.' }
    if (-not $seen.Add($fingerprint)) { throw 'The reviewed-finding baseline contains a duplicate fingerprint.' }

    & git -C $RepositoryRoot merge-base --is-ancestor $commit $refToCheck 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'A reviewed commit is not an ancestor of the governed ref.' }
    & git -C $RepositoryRoot cat-file -e "$commit`:$path" 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'A reviewed path does not exist at its exact commit.' }
    $lineCountOutput = @(Invoke-Git @('show', "$commit`:$path") 'Unable to validate a reviewed line range.')
    if ($endLine -gt $lineCountOutput.Count) { throw 'A reviewed line range is outside the historical file.' }
}

$rawReport = Get-Content -LiteralPath $ReportPath -Raw
$reported = if ([string]::IsNullOrWhiteSpace($rawReport)) { @() } else { @($rawReport | ConvertFrom-Json) }
$reportedByFingerprint = @{}
foreach ($finding in $reported) {
    foreach ($property in @('Fingerprint', 'Commit', 'File', 'RuleID', 'StartLine', 'EndLine')) {
        if ($null -eq $finding.PSObject.Properties[$property]) { throw 'The Gitleaks report is missing required non-secret metadata.' }
    }
    $fingerprint = [string]$finding.Fingerprint
    if ($reportedByFingerprint.ContainsKey($fingerprint)) { throw 'The Gitleaks report contains a duplicate fingerprint.' }
    $reportedByFingerprint[$fingerprint] = $finding
}

if ($reportedByFingerprint.Count -ne $reviewed.Count) {
    throw "Historical Gitleaks findings changed: expected $($reviewed.Count), reported $($reportedByFingerprint.Count)."
}

foreach ($item in $reviewed) {
    $fingerprint = [string]$item.fingerprint
    if (-not $reportedByFingerprint.ContainsKey($fingerprint)) { throw 'A reviewed fingerprint is no longer present; baseline reconciliation is required.' }
    $finding = $reportedByFingerprint[$fingerprint]
    $reportedPath = ([string]$finding.File).Replace('\', '/')
    if ([string]$finding.Commit -cne [string]$item.commit -or
        $reportedPath -cne [string]$item.path -or
        [string]$finding.RuleID -cne [string]$item.ruleId -or
        [int]$finding.StartLine -ne [int]$item.startLine -or
        [int]$finding.EndLine -ne [int]$item.endLine) {
        throw 'A reviewed fingerprint has different non-secret metadata; baseline reconciliation is required.'
    }
}

Write-Output "Reviewed historical findings PASS: $($reviewed.Count)/$($reviewed.Count) exact fingerprints; no candidate-content exception was applied."
