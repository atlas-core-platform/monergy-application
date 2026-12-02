[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$BaseSha,
    [Parameter(Mandatory = $true)][string]$HeadSha,
    [string]$RepositoryRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
    [switch]$ListOnly,
    [string]$OutputPath = '.artifacts/ci/changed-csharp-format.json'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Invoke-GitBytes {
    param([string[]]$Arguments)
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.FileName = 'git'
    $start.WorkingDirectory = $RepositoryRoot
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    foreach ($argument in $Arguments) { [void]$start.ArgumentList.Add($argument) }
    $process = [System.Diagnostics.Process]::Start($start)
    if ($null -eq $process) { throw 'Unable to start git.' }
    $memory = [System.IO.MemoryStream]::new()
    try {
        $process.StandardOutput.BaseStream.CopyTo($memory)
        $errorText = $process.StandardError.ReadToEnd()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "git command failed: $errorText" }
        return ,$memory.ToArray()
    }
    finally { $memory.Dispose(); $process.Dispose() }
}

function Read-GitText {
    param([string[]]$Arguments)
    return ([System.Text.UTF8Encoding]::new($false, $true)).GetString(
        (Invoke-GitBytes -Arguments $Arguments)).Trim()
}

if ($BaseSha -cnotmatch '^[a-f0-9]{40}$' -or $HeadSha -cnotmatch '^[a-f0-9]{40}$') {
    throw 'A complete lowercase 40-character Git SHA is required for each revision.'
}
$root = (Resolve-Path -LiteralPath $RepositoryRoot).Path
$actualHead = Read-GitText -Arguments @('rev-parse', 'HEAD')
if ($actualHead -cne $HeadSha) { throw 'Checked-out HEAD differs from the trusted Candidate identity.' }
$ancestor = Read-GitText -Arguments @('merge-base', $BaseSha, $HeadSha)
if ($ancestor -cne $BaseSha) { throw 'Candidate comparison base is not an ancestor.' }
if (-not $ListOnly) {
    $governedBase = Read-GitText -Arguments @('merge-base', 'origin/main', $HeadSha)
    if ($governedBase -cne $BaseSha) { throw 'Candidate comparison does not match governed origin/main ancestry.' }
}
$bytes = Invoke-GitBytes -Arguments @('diff', '--no-ext-diff', '--no-textconv',
    '--no-renames', '--diff-filter=ACMR', '--name-only', '-z', $BaseSha, $HeadSha, '--')
$raw = ([System.Text.UTF8Encoding]::new($false, $true)).GetString($bytes)
if ($raw.Length -gt 0 -and $raw[-1] -ne [char]0) { throw 'Git path list was not NUL terminated.' }
$paths = @($raw.Split([char]0, [System.StringSplitOptions]::RemoveEmptyEntries) |
    Where-Object { $_ -cmatch '\.cs
foreach ($path in $paths) {
    if ($path -match '(^|/)\.\.?(/|$)' -or [System.IO.Path]::IsPathRooted($path)) {
        throw 'Unsafe C# path discovered in candidate diff.'
    }
    $resolved = [System.IO.Path]::GetFullPath((Join-Path $root $path))
    if (-not $resolved.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar,
        [System.StringComparison]::OrdinalIgnoreCase) -or
        -not [System.IO.File]::Exists($resolved)) {
        throw "Candidate C# path is missing or escapes checkout: $path"
    }
}
$report = [ordered]@{
    policy = 'changed-csharp-v1'
    baseSha = $BaseSha
    headSha = $HeadSha
    touchedCSharpCount = $paths.Count
    touchedCSharpPaths = @($paths)
    formatter = if ($ListOnly) { 'NOT_RUN_DISCOVERY_ONLY' } else { 'PENDING' }
}
$target = Join-Path $root $OutputPath
$folder = Split-Path -Parent $target
New-Item -ItemType Directory -Force -Path $folder | Out-Null
if (-not $ListOnly -and $paths.Count -gt 0) {
    $sdk = (& dotnet --version)
    if ($LASTEXITCODE -ne 0 -or $sdk.Trim() -cne '10.0.401') {
        throw 'The governed formatter requires .NET SDK 10.0.401 exactly.'
    }
    $solution = Join-Path $root 'Monergy.Application.slnx'
    if (-not (Test-Path -LiteralPath $solution)) { throw 'C# solution is missing.' }
    Push-Location $root
    try {
        & dotnet format whitespace $solution --verify-no-changes --no-restore --include @paths
        if ($LASTEXITCODE -ne 0) { throw 'Changed-file C# formatting failed.' }
    }
    finally { Pop-Location }
    $report.formatter = 'PASS'
}
elseif (-not $ListOnly) { $report.formatter = 'NO_TOUCHED_CSHARP' }
$report | ConvertTo-Json -Depth 6 |
    Set-Content -LiteralPath $target -Encoding utf8
Write-Output "Changed C# format scope: $($paths.Count) files; $($report.formatter)."
 } | Sort-Object -CaseSensitive -Unique)
foreach ($path in $paths) {
    if ($path -match '(^|/)\.\.?(/|$)' -or [System.IO.Path]::IsPathRooted($path)) {
        throw 'Unsafe C# path discovered in candidate diff.'
    }
    $resolved = [System.IO.Path]::GetFullPath((Join-Path $root $path))
    if (-not $resolved.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar,
        [System.StringComparison]::OrdinalIgnoreCase) -or
        -not [System.IO.File]::Exists($resolved)) {
        throw "Candidate C# path is missing or escapes checkout: $path"
    }
}
$report = [ordered]@{
    policy = 'changed-csharp-v1'
    baseSha = $BaseSha
    headSha = $HeadSha
    touchedCSharpCount = $paths.Count
    touchedCSharpPaths = @($paths)
    formatter = if ($ListOnly) { 'NOT_RUN_DISCOVERY_ONLY' } else { 'PENDING' }
}
$target = Join-Path $root $OutputPath
$folder = Split-Path -Parent $target
New-Item -ItemType Directory -Force -Path $folder | Out-Null
if (-not $ListOnly -and $paths.Count -gt 0) {
    $sdk = (& dotnet --version)
    if ($LASTEXITCODE -ne 0 -or $sdk.Trim() -cne '10.0.401') {
        throw 'The governed formatter requires .NET SDK 10.0.401 exactly.'
    }
    $solution = Join-Path $root 'Monergy.Application.slnx'
    if (-not (Test-Path -LiteralPath $solution)) { throw 'C# solution is missing.' }
    Push-Location $root
    try {
        & dotnet format whitespace $solution --verify-no-changes --no-restore --include @paths
        if ($LASTEXITCODE -ne 0) { throw 'Changed-file C# formatting failed.' }
    }
    finally { Pop-Location }
    $report.formatter = 'PASS'
}
elseif (-not $ListOnly) { $report.formatter = 'NO_TOUCHED_CSHARP' }
$report | ConvertTo-Json -Depth 6 |
    Set-Content -LiteralPath $target -Encoding utf8
Write-Output "Changed C# format scope: $($paths.Count) files; $($report.formatter)."
