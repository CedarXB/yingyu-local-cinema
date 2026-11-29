param([string]$NodePath = '', [string]$NodeLicensePath = '')

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $NodePath) { $NodePath = (Get-Command node -ErrorAction Stop).Source }
$nodeVersion = & $NodePath --version
if ($LASTEXITCODE -ne 0 -or [int]($nodeVersion.TrimStart('v').Split('.')[0]) -lt 22) { throw 'Node.js 22 or newer is required.' }
$platform = & $NodePath -p 'process.platform + ''/'' + process.arch'
if ($platform -ne 'win32/x64') { throw 'The portable release requires a Windows x64 Node.js executable.' }
if (-not $NodeLicensePath) {
    if ($nodeVersion -ne 'v22.20.0') { throw 'Pass -NodeLicensePath for the exact Node.js version being bundled.' }
    $NodeLicensePath = Join-Path $projectRoot 'runtime/NODE-LICENSE.txt'
}
if (-not (Test-Path -LiteralPath $NodeLicensePath)) { throw 'The matching Node.js license is required.' }
$version = (Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$releaseName = "Yingyu-$version-Windows-x64"
$buildRoot = Join-Path $projectRoot ('.runtime/releases/' + [guid]::NewGuid().ToString('N'))
$stage = Join-Path $buildRoot $releaseName
New-Item -ItemType Directory -Path $stage -Force | Out-Null

# Only runtime files and required third-party notices are distributed.
$inputs = @(
    'public/index.html', 'public/app.js', 'public/device-ui.js', 'public/playback-utils.js', 'public/pgs-subtitles.js',
    'public/text-subtitles.js', 'public/playback-diagnostics.js', 'public/styles.css', 'public/mobile.css',
    'public/assets/cinema-hero.webp', 'public/assets/favicon.svg',
    'public/vendor/hls.min.js', 'public/vendor/qrcode.mjs', 'public/vendor/HLS-LICENSE.txt', 'public/vendor/NOTICE.md',
    'server/index.mjs', 'server/media-pipeline.mjs', 'server/library-display.mjs', 'server/discovery.mjs', 'server/instance-utils.mjs', 'server/launch.mjs', 'server/stop.mjs',
    'runtime/ffmpeg.exe', 'runtime/ffprobe.exe', 'runtime/COPYING.GPLv3.txt', 'runtime/README.md',
    '启动播放器.exe', '启动播放器.bat', '停止播放器.bat'
)
foreach ($name in $inputs) {
    $target = Join-Path $stage $name
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $projectRoot $name) -Destination $target
}
# CMD entry points must remain ASCII with CRLF even after source normalization.
foreach ($name in @('启动播放器.bat', '停止播放器.bat')) {
    $entryPath = Join-Path $stage $name
    $entryText = [IO.File]::ReadAllText($entryPath)
    if ($entryText -match '[^\x00-\x7F]') { throw "Batch entry must be ASCII: $name" }
    [IO.File]::WriteAllText($entryPath, ($entryText -replace '\r?\n', "`r`n"), [Text.Encoding]::ASCII)
}
Copy-Item -LiteralPath $NodePath -Destination (Join-Path $stage 'runtime/node.exe')
Copy-Item -LiteralPath $NodeLicensePath -Destination (Join-Path $stage 'runtime/NODE-LICENSE.txt') -Force
$readme = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'portable-readme.txt')).Replace('{{VERSION}}', $version)
[IO.File]::WriteAllText((Join-Path $stage '使用说明.txt'), $readme, [Text.UTF8Encoding]::new($true))
$files = @(Get-ChildItem -LiteralPath $stage -File -Recurse | Sort-Object FullName | ForEach-Object {
    [ordered]@{
        path = $_.FullName.Substring($stage.Length + 1).Replace('\', '/')
        bytes = $_.Length
        sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    }
})
$manifest = [ordered]@{ version = $version; builtAt = [DateTime]::UtcNow.ToString('o'); platform = $platform; nodeVersion = $nodeVersion; tvVersion = '1.0.0'; files = $files }
[IO.File]::WriteAllText((Join-Path $stage 'release-manifest.json'), ($manifest | ConvertTo-Json -Depth 6) + "`n", [Text.UTF8Encoding]::new($false))
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = Join-Path $projectRoot "dist/$releaseName.zip"
if (Test-Path -LiteralPath $zip) { throw "Release already exists: $zip. Preserve it or move it before packaging again." }
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [IO.Compression.CompressionLevel]::Optimal, $true)
$checksum = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$zip.sha256", "$checksum  $releaseName.zip`n", [Text.UTF8Encoding]::new($false))
[ordered]@{ archive = $zip; bytes = (Get-Item -LiteralPath $zip).Length; sha256 = $checksum; stage = $stage; files = $files.Count } | ConvertTo-Json
