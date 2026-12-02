[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$verifier = Join-Path $PSScriptRoot 'Invoke-ChangedCSharpFormat.ps1'
$temp = Join-Path ([System.IO.Path]::GetTempPath()) ('monergy-format-policy-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $temp | Out-Null
function Git {
    param([string[]]$Arguments)
    & git -C $temp @Arguments 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Test fixture git command failed: $($Arguments -join ' ')" }
}
function Sha { (& git -C $temp rev-parse HEAD).Trim() }
function ExpectFailure {
    param([scriptblock]$Action, [string]$Description)
    $rejected = $false
    try { & $Action | Out-Null } catch { $rejected = $true }
    if (-not $rejected) { throw "Expected fail-closed result: $Description" }
}
try {
    Git -Arguments @('init', '-q')
    Git -Arguments @('config', 'user.email', 'format-test@example.invalid')
    Git -Arguments @('config', 'user.name', 'Formatting Test')
    Set-Content -LiteralPath (Join-Path $temp 'Old.cs') -Value 'public class Old {}'
    Set-Content -LiteralPath (Join-Path $temp 'Deleted.cs') -Value 'public class Deleted {}'
    Set-Content -LiteralPath (Join-Path $temp 'README.md') -Value 'Unrelated documentation'
    Git -Arguments @('add', '.')
    Git -Arguments @('commit', '-qm', 'baseline')
    $base = Sha

    Git -Arguments @('mv', 'Old.cs', 'Renamed with space.cs')
    Remove-Item -LiteralPath (Join-Path $temp 'Deleted.cs')
    Set-Content -LiteralPath (Join-Path $temp 'New.cs') -Value 'public class New {}'
    Set-Content -LiteralPath (Join-Path $temp 'README.md') -Value 'Updated documentation'
    Git -Arguments @('add', '-A')
    Git -Arguments @('commit', '-qm', 'candidate')
    $head = Sha

    & $verifier -BaseSha $base -HeadSha $head -RepositoryRoot $temp -ListOnly -OutputPath 'evidence.json' | Out-Null
    $report = Get-Content -LiteralPath (Join-Path $temp 'evidence.json') -Raw | ConvertFrom-Json
    $actual = @($report.touchedCSharpPaths | Sort-Object)
    $expected = @('New.cs', 'Renamed with space.cs')
    if (@(Compare-Object -ReferenceObject $expected -DifferenceObject $actual).Count -gt 0) {
        throw "Touched-file discovery mismatch: $($actual -join ', ')"
    }
    if ($report.formatter -cne 'NOT_RUN_DISCOVERY_ONLY') { throw 'Discovery must not claim formatter success.' }

    ExpectFailure { & $verifier -BaseSha ('0' * 40) -HeadSha $head -RepositoryRoot $temp -ListOnly } 'foreign base'
    ExpectFailure { & $verifier -BaseSha $base -HeadSha ('0' * 40) -RepositoryRoot $temp -ListOnly } 'wrong candidate HEAD'
    ExpectFailure { & $verifier -BaseSha 'invalid' -HeadSha $head -RepositoryRoot $temp -ListOnly } 'malformed revision'

    # A candidate-added path absent in the checkout must be rejected, not silently skipped.
    Remove-Item -LiteralPath (Join-Path $temp 'New.cs')
    ExpectFailure { & $verifier -BaseSha $base -HeadSha $head -RepositoryRoot $temp -ListOnly } 'unreadable changed C# path'
    Write-Output 'Changed-file discovery self-tests PASS: renamed, added, deleted, spaced, unrelated, stale HEAD, invalid base and missing file.'
}
finally {
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
