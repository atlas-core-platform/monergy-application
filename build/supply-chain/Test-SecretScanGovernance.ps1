[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$GitleaksPath,
    [string]$ExpectedScannerVersion = '8.30.1'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Invoke-TestGit {
    param([string]$Root, [string[]]$Arguments)
    & git -C $Root @Arguments *> $null
    if ($LASTEXITCODE -ne 0) { throw "Test Git command failed with exit code $LASTEXITCODE." }
}

function Invoke-TestScan {
    param([string[]]$Arguments, [int[]]$AllowedExitCodes)
    & $GitleaksPath @Arguments *> $null
    $exitCode = $LASTEXITCODE
    if ($AllowedExitCodes -notcontains $exitCode) { throw "Gitleaks negative-test command returned unexpected exit code $exitCode." }
    return $exitCode
}

if (-not (Test-Path -LiteralPath $GitleaksPath -PathType Leaf)) { throw 'Pinned Gitleaks executable is missing.' }
$version = ((& $GitleaksPath version 2>&1) -join ' ').Trim()
if ($LASTEXITCODE -ne 0 -or $version -notmatch "(^|\s)v?$([regex]::Escape($ExpectedScannerVersion))(\s|$)") {
    throw 'Pinned Gitleaks version verification failed.'
}

$tempBase = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$testRoot = Join-Path $tempBase ("monergy-gitleaks-governance-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot -Force | Out-Null
try {
    Invoke-TestGit $testRoot @('init', '--quiet')
    Invoke-TestGit $testRoot @('config', 'user.name', 'Monergy Security Test')
    Invoke-TestGit $testRoot @('config', 'user.email', 'security-test@example.invalid')

    $first = ('g' + 'hp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8')
    Set-Content -LiteralPath (Join-Path $testRoot 'historical.txt') -Value ("credential = '$first'") -Encoding utf8NoBOM
    Invoke-TestGit $testRoot @('add', 'historical.txt')
    Invoke-TestGit $testRoot @('commit', '--quiet', '-m', 'negative fixture one')
    Remove-Item -LiteralPath (Join-Path $testRoot 'historical.txt')
    Invoke-TestGit $testRoot @('add', '-u')
    Invoke-TestGit $testRoot @('commit', '--quiet', '-m', 'remove negative fixture one')

    $historyOne = Join-Path $testRoot 'history-one.json'
    $exit = Invoke-TestScan @('git', $testRoot, '--no-banner', '--redact', '--report-format', 'json', '--report-path', $historyOne, '--exit-code', '17') @(17)
    $finding = @((Get-Content -LiteralPath $historyOne -Raw | ConvertFrom-Json))[0]
    $commit = [string]$finding.Commit
    $path = ([string]$finding.File).Replace('\', '/')
    $baseline = [ordered]@{
        schemaVersion = '1.0.0'
        scanner = 'gitleaks'
        scannerVersion = $ExpectedScannerVersion
        governedRef = 'HEAD'
        review = [ordered]@{ status = 'APPROVED_LOCAL_SECURITY_REVIEW'; authority = 'MONERGY-ISSUE-283'; reviewedAt = '2026-12-03'; sourceRun = 193; findingCount = 1 }
        findings = @([ordered]@{
            fingerprint = [string]$finding.Fingerprint
            commit = $commit
            path = $path
            ruleId = [string]$finding.RuleID
            startLine = [int]$finding.StartLine
            endLine = [int]$finding.EndLine
            classification = 'FALSE_POSITIVE_SYNTHETIC_NON_AUTHENTICATING_TEST_VALUE'
            rationale = 'Disposable adversarial scanner-governance fixture with no external authentication capability.'
        })
    }
    $baselinePath = Join-Path $testRoot 'baseline.json'
    $baseline | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $baselinePath -Encoding utf8NoBOM
    & (Join-Path $PSScriptRoot 'Test-ReviewedHistoryFindings.ps1') -ReportPath $historyOne -BaselinePath $baselinePath -RepositoryRoot $testRoot -ExpectedScannerVersion $ExpectedScannerVersion -GovernedRef HEAD *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Exact historical-fingerprint baseline did not accept its reviewed finding.' }

    $second = ('g' + 'hp_' + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3h2')
    Set-Content -LiteralPath (Join-Path $testRoot 'new-history.txt') -Value ("credential = '$second'") -Encoding utf8NoBOM
    Invoke-TestGit $testRoot @('add', 'new-history.txt')
    Invoke-TestGit $testRoot @('commit', '--quiet', '-m', 'negative fixture two')
    Remove-Item -LiteralPath (Join-Path $testRoot 'new-history.txt')
    Invoke-TestGit $testRoot @('add', '-u')
    Invoke-TestGit $testRoot @('commit', '--quiet', '-m', 'remove negative fixture two')
    $historyTwo = Join-Path $testRoot 'history-two.json'
    $exit = Invoke-TestScan @('git', $testRoot, '--no-banner', '--redact', '--report-format', 'json', '--report-path', $historyTwo, '--exit-code', '17') @(17)
    $historyRejected = $false
    try {
        & (Join-Path $PSScriptRoot 'Test-ReviewedHistoryFindings.ps1') -ReportPath $historyTwo -BaselinePath $baselinePath -RepositoryRoot $testRoot -ExpectedScannerVersion $ExpectedScannerVersion -GovernedRef HEAD *> $null
    } catch { $historyRejected = $true }
    if (-not $historyRejected) { throw 'A new historical fingerprint was incorrectly accepted by the reviewed baseline.' }

    $third = ('g' + 'hp_' + 'Q2w3E4r5T6y7U8i9O0p1A2s3D4f5G6h7J8k9')
    Set-Content -LiteralPath (Join-Path $testRoot 'candidate.txt') -Value ("credential = '$third'") -Encoding utf8NoBOM
    $candidateReport = Join-Path $testRoot 'candidate.json'
    $exit = Invoke-TestScan @('dir', $testRoot, '--no-banner', '--redact', '--report-format', 'json', '--report-path', $candidateReport, '--exit-code', '17') @(17)

    Write-Output 'Secret scan governance PASS: exact reviewed history accepted; new history and candidate-content exposures rejected.'
} finally {
    $resolvedTestRoot = [IO.Path]::GetFullPath($testRoot)
    if (-not $resolvedTestRoot.StartsWith($tempBase, [StringComparison]::OrdinalIgnoreCase) -or
        [IO.Path]::GetFileName($resolvedTestRoot) -cnotmatch '^monergy-gitleaks-governance-[0-9a-f]{32}$') {
        throw 'Refusing to remove an unexpected secret-scan test path.'
    }
    if (Test-Path -LiteralPath $resolvedTestRoot) { Remove-Item -LiteralPath $resolvedTestRoot -Recurse -Force }
}
