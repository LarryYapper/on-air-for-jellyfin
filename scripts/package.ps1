param(
    [string]$Version = "1.0.0",
    [string]$TagName = "v1.0.0",
    [string]$RepositoryUrl = "https://github.com/LarryYapper/on-air-for-jellyfin",
    [string[]]$Targets = @("jf10.10", "jf10.11", "jf12"),
    [switch]$SkipTests,
    [switch]$NoRestore
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$WebDir = Join-Path $RepoRoot "web"
$PluginCsproj = Join-Path $RepoRoot "src/Jellyfin.Plugin.OnAir/Jellyfin.Plugin.OnAir.csproj"
$TestsCsproj = Join-Path $RepoRoot "tests/Jellyfin.Plugin.OnAir.Tests/Jellyfin.Plugin.OnAir.Tests.csproj"
$SlnPath = Join-Path $RepoRoot "Jellyfin.Plugin.OnAir.sln"
$DistDir = Join-Path $RepoRoot "dist"
$ManifestPath = Join-Path $RepoRoot "manifest.json"

# Prefer a .NET 10+ SDK on PATH; fall back to user-local dotnet-install location if present.
function Resolve-DotnetExe {
    param([int]$MinMajor = 10)
    $candidates = @("dotnet")
    if ($env:LOCALAPPDATA) {
        $localExe = Join-Path $env:LOCALAPPDATA "Microsoft\dotnet\dotnet.exe"
        if (Test-Path $localExe) { $candidates += $localExe }
    }
    if ($env:HOME) {
        $homeExe = Join-Path $env:HOME ".dotnet/dotnet"
        if (Test-Path $homeExe) { $candidates += $homeExe }
    }
    foreach ($exe in $candidates) {
        try {
            $sdks = & $exe --list-sdks 2>$null
            if ($sdks -and ($sdks | Where-Object { $_ -match '^(\d+)\.' -and [int]$Matches[1] -ge $MinMajor })) {
                return $exe
            }
        } catch {}
    }
    return "dotnet"
}

function Resolve-DotnetRuntimeExe {
    param([int]$TargetMajor, [string]$PreferredExe)
    $candidates = @($PreferredExe, "dotnet") | Select-Object -Unique
    foreach ($exe in $candidates) {
        try {
            $runtimes = & $exe --list-runtimes 2>$null
            if ($runtimes -and ($runtimes | Where-Object { $_ -match "^Microsoft\.NETCore\.App $TargetMajor\." })) {
                return $exe
            }
        } catch {}
    }
    return $PreferredExe
}

$DotnetExe = Resolve-DotnetExe -MinMajor 10
$DotnetNet8Exe = Resolve-DotnetRuntimeExe -TargetMajor 8 -PreferredExe $DotnetExe
$DotnetNet10Exe = Resolve-DotnetRuntimeExe -TargetMajor 10 -PreferredExe $DotnetExe
Write-Host "Using SDK: $DotnetExe" -ForegroundColor DarkGray

# Normalize Version to Major.Minor.Patch so each Jellyfin ABI gets a distinct 4th revision segment
# (ordered newest ABI highest so Jellyfin's Plugin Catalog always picks the exact matching binary).
$verParts = $Version.TrimStart('v').Split('.')
while ($verParts.Count -lt 3) { $verParts += '0' }
$BaseVer3 = ($verParts[0..2]) -join '.'

$AllTargetDefs = @(
    @{ Id = "jf10.10"; Tfm = "net8.0";  TargetAbi = "10.10.0.0"; Revision = 0; Label = "Jellyfin 10.10.x (.NET 8)";  RunTests = $true  },
    @{ Id = "jf10.11"; Tfm = "net9.0";  TargetAbi = "10.11.0.0"; Revision = 1; Label = "Jellyfin 10.11.x (.NET 9)";  RunTests = $false },
    @{ Id = "jf12";    Tfm = "net10.0"; TargetAbi = "12.0.0.0";  Revision = 2; Label = "Jellyfin 12.x (.NET 10)";    RunTests = $true  }
)

$SelectedTargets = @($AllTargetDefs | Where-Object { $Targets -contains $_.Id })
if ($SelectedTargets.Count -eq 0) {
    throw "No valid targets selected. Supported values: jf10.10, jf10.11, jf12"
}

Write-Host "==> [1/5] Building frontend TypeScript bundle..." -ForegroundColor Cyan
Push-Location $WebDir
try {
    if (-not (Test-Path "node_modules")) {
        npm install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed." }
    }
    npm run typecheck
    if ($LASTEXITCODE -ne 0) { throw "TypeScript typecheck failed." }

    if (-not $SkipTests) {
        npm test
        if ($LASTEXITCODE -ne 0) { throw "Frontend Vitest suite failed." }
    }

    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Vite production build failed." }
}
finally {
    Pop-Location
}

Write-Host "==> [2/5] Restoring & testing C# solution ($BaseVer3)..." -ForegroundColor Cyan
if (-not $NoRestore) {
    & $DotnetExe restore $SlnPath -m:1
    if ($LASTEXITCODE -ne 0) { throw "dotnet restore failed." }
}

if (-not $SkipTests) {
    foreach ($t in ($SelectedTargets | Where-Object { $_.RunTests })) {
        Write-Host "    Running xUnit tests on $($t.Tfm) ($($t.Label))..." -ForegroundColor DarkCyan
        $testExe = if ($t.Tfm -eq "net8.0") { $DotnetNet8Exe } else { $DotnetNet10Exe }
        & $testExe test $TestsCsproj -f $t.Tfm -c Release -m:1 --no-restore
        if ($LASTEXITCODE -ne 0) { throw "dotnet test ($($t.Tfm)) failed." }
    }
}

Write-Host "==> [3/5] Publishing & packaging Jellyfin plugin targets..." -ForegroundColor Cyan
if (Test-Path $DistDir) {
    Remove-Item -Recurse -Force $DistDir
}
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

Add-Type -AssemblyName System.IO.Compression.FileSystem
$timestamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$BuiltArtifacts = @()

foreach ($t in $SelectedTargets) {
    $ver4 = "$BaseVer3.$($t.Revision)"
    $publishDir = Join-Path $DistDir $t.Id
    $stagingDir = Join-Path $DistDir ("staging_" + $t.Id)
    $zipName = "on-air_${ver4}_$($t.Id).zip"
    $zipPath = Join-Path $DistDir $zipName

    New-Item -ItemType Directory -Force -Path $publishDir | Out-Null
    New-Item -ItemType Directory -Force -Path $stagingDir | Out-Null

    Write-Host "    Publishing $($t.Label) [$($t.Tfm)] -> v$ver4..." -ForegroundColor DarkCyan
    & $DotnetExe publish $PluginCsproj `
        -f $t.Tfm `
        -c Release `
        -m:1 `
        --no-restore `
        -o $publishDir `
        "-p:Version=$ver4" `
        "-p:AssemblyVersion=$ver4" `
        "-p:FileVersion=$ver4"
    if ($LASTEXITCODE -ne 0) { throw "dotnet publish ($($t.Tfm)) failed." }

    $dllPath = Join-Path $publishDir "Jellyfin.Plugin.OnAir.dll"
    if (-not (Test-Path $dllPath)) {
        throw "Expected plugin DLL not found at $dllPath"
    }

    Copy-Item $dllPath -Destination $stagingDir
    [System.IO.Compression.ZipFile]::CreateFromDirectory(
        $stagingDir,
        $zipPath,
        [System.IO.Compression.CompressionLevel]::Optimal,
        $false
    )
    Remove-Item -Recurse -Force $stagingDir

    $md5 = (Get-FileHash -Path $zipPath -Algorithm MD5).Hash.ToLowerInvariant()
    $sourceUrl = "$($RepositoryUrl.TrimEnd('/'))/releases/download/$TagName/$zipName"

    $BuiltArtifacts += [PSCustomObject]@{
        Id        = $t.Id
        Label     = $t.Label
        Tfm       = $t.Tfm
        Version   = $ver4
        TargetAbi = $t.TargetAbi
        DllPath   = $dllPath
        ZipPath   = $zipPath
        ZipName   = $zipName
        Md5       = $md5
        SourceUrl = $sourceUrl
    }
}

Write-Host "==> [4/5] Updating manifest.json..." -ForegroundColor Cyan
$manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
$pluginEntry = $manifest[0]

$imageUrl = "$($RepositoryUrl.TrimEnd('/').Replace('https://github.com/', 'https://raw.githubusercontent.com/'))/main/images/logo.png"
if ($pluginEntry.PSObject.Properties['imageUrl']) {
    $pluginEntry.imageUrl = $imageUrl
} else {
    $pluginEntry | Add-Member -NotePropertyName imageUrl -NotePropertyValue $imageUrl
}

# Preserve older releases (different Major.Minor.Patch), replace entries for the current BaseVer3
$existingOther = @($pluginEntry.versions | Where-Object {
    -not $_.version.StartsWith("$BaseVer3.")
})

# Order newest ABI first (jf12 -> jf10.11 -> jf10.10)
$newEntries = @()
foreach ($a in ($BuiltArtifacts | Sort-Object { [version]$_.Version } -Descending)) {
    $newEntries += [PSCustomObject]@{
        version   = $a.Version
        changelog = "On Air Watch Planner $BaseVer3 for $($a.Label)."
        targetAbi = $a.TargetAbi
        sourceUrl = $a.SourceUrl
        checksum  = $a.Md5
        timestamp = $timestamp
    }
}

$pluginEntry.versions = @($newEntries) + @($existingOther)
$manifestJson = ConvertTo-Json -InputObject @($pluginEntry) -Depth 10
[System.IO.File]::WriteAllText($ManifestPath, $manifestJson + "`n", (New-Object System.Text.UTF8Encoding($false)))

Write-Host "==> [5/5] Build complete!" -ForegroundColor Green
foreach ($a in $BuiltArtifacts) {
    Write-Host ""
    Write-Host "  [$($a.Label)] v$($a.Version) (targetAbi $($a.TargetAbi))" -ForegroundColor White
    Write-Host "    DLL : $($a.DllPath)"
    Write-Host "    Zip : $($a.ZipPath)"
    Write-Host "    MD5 : $($a.Md5)"
}
Write-Host ""
Write-Host "  Manifest: $ManifestPath"
