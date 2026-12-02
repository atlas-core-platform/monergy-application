[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$verifier = Join-Path $PSScriptRoot 'Invoke-ChangedCSharpFormat.ps1'
$temp = Join-Path ([System.IO.Path]::GetTempPath()) ('monergy-format-policy-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $temp | Out-Null
$verifierText = Get-Content -LiteralPath $verifier -Raw
if ([regex]::Matches($verifierText, [regex]::Escape("policy = 'changed-csharp-v1'")).Count -ne 1 -or
    [regex]::Matches($verifierText, [regex]::Escape('Changed C# format scope:')).Count -ne 1 -or
    -not $verifierText.Contains("Where-Object { `$_ -cmatch '\.cs$' } | Sort-Object -CaseSensitive -Unique")) {
    throw 'Changed-file verifier source contract is duplicated or incomplete.'
}
function Invoke-FixtureGit {
    param([string[]]$Arguments)
    & git.exe -C $temp @Arguments 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Test fixture git command failed: $($Arguments -join ' ')" }
}
function Sha { (& git.exe -C $temp rev-parse HEAD).Trim() }
function ExpectFailure {
    param([scriptblock]$Action, [string]$Description)
    $rejected = $false
    try { & $Action | Out-Null } catch { $rejected = $true }
    if (-not $rejected) { throw "Expected fail-closed result: $Description" }
}
try {
    Invoke-FixtureGit -Arguments @('init', '-q')
    Invoke-FixtureGit -Arguments @('config', 'user.email', 'format-test@example.invalid')
    Invoke-FixtureGit -Arguments @('config', 'user.name', 'Formatting Test')
    Set-Content -LiteralPath (Join-Path $temp 'Old.cs') -Value 'public class Old {}'
    Set-Content -LiteralPath (Join-Path $temp 'Deleted.cs') -Value 'public class Deleted {}'
    Set-Content -LiteralPath (Join-Path $temp 'README.md') -Value 'Unrelated documentation'
    Invoke-FixtureGit -Arguments @('add', '.')
    Invoke-FixtureGit -Arguments @('commit', '-qm', 'baseline')
    $base = Sha

    Invoke-FixtureGit -Arguments @('mv', 'Old.cs', 'Renamed with space.cs')
    Remove-Item -LiteralPath (Join-Path $temp 'Deleted.cs')
    Set-Content -LiteralPath (Join-Path $temp 'New.cs') -Value 'public class New {}'
    Set-Content -LiteralPath (Join-Path $temp 'README.md') -Value 'Updated documentation'
    Invoke-FixtureGit -Arguments @('add', '-A')
    Invoke-FixtureGit -Arguments @('commit', '-qm', 'candidate')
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

    # Exercise the actual pinned formatter with a real malformed C# fixture.
    $fixture = Join-Path $temp 'formatter-fixture'
    New-Item -ItemType Directory -Force -Path $fixture | Out-Null
    & dotnet new classlib --name FormatFixture --output $fixture --no-restore | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Unable to create real formatter fixture.' }
    Set-Content -LiteralPath (Join-Path $fixture 'Monergy.Application.slnx') -Value @'
<Solution>
  <Project Path="FormatFixture.csproj" />
</Solution>
'@
    Set-Content -LiteralPath (Join-Path $fixture 'Bad.cs') -Value 'namespace Formatting; public class Bad{public int Value{get;set;}}'
    & dotnet restore (Join-Path $fixture 'Monergy.Application.slnx') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Unable to restore real formatter fixture.' }
    & git.exe -C $fixture init -q
    & git.exe -C $fixture config user.email 'format-test@example.invalid'
    & git.exe -C $fixture config user.name 'Formatting Test'
    & git.exe -C $fixture add .
    & git.exe -C $fixture commit -qm 'baseline'
    if ($LASTEXITCODE -ne 0) { throw 'Unable to commit formatter fixture baseline.' }
    $fixtureBase = (& git.exe -C $fixture rev-parse HEAD).Trim()
    Add-Content -LiteralPath (Join-Path $fixture 'Bad.cs') -Value 'public class AlsoBad{public string Name{get;set;}="x";}'
    & git.exe -C $fixture add Bad.cs
    & git.exe -C $fixture commit -qm 'bad C# candidate'
    if ($LASTEXITCODE -ne 0) { throw 'Unable to commit formatter fixture change.' }
    $fixtureHead = (& git.exe -C $fixture rev-parse HEAD).Trim()
    & git.exe -C $fixture remote add origin $fixture
    & git.exe -C $fixture fetch -q origin ($fixtureBase + ':refs/remotes/origin/main')
    if ($LASTEXITCODE -ne 0) { throw 'Unable to establish trusted fixture baseline.' }
    ExpectFailure {
        & $verifier -BaseSha $fixtureBase -HeadSha $fixtureHead -RepositoryRoot $fixture -OutputPath 'formatter-evidence.json'
    } 'real SDK formatter must reject badly formatted touched C#'
    Write-Output 'Real pinned dotnet format whitespace negative test PASS.'

}
finally {
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
