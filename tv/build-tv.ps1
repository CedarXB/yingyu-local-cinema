param(
    [string[]]$Tasks = @('assembleRelease'),
    [string]$JavaHome = '',
    [string]$SdkRoot = ''
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$toolsRoot = Join-Path $projectRoot '.runtime/android-build'

if (-not $JavaHome) {
    $localJdk = Get-ChildItem -LiteralPath (Join-Path $toolsRoot 'jdk') -Directory -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin/javac.exe') } |
        Select-Object -First 1
    if ($localJdk) { $JavaHome = $localJdk.FullName }
    elseif ($env:JAVA_HOME) { $JavaHome = $env:JAVA_HOME }
}
if (-not $JavaHome -or -not (Test-Path -LiteralPath (Join-Path $JavaHome 'bin/java.exe'))) {
    throw 'JDK 17 is required. Put a portable JDK under .runtime/android-build/jdk or pass -JavaHome.'
}
if (-not $SdkRoot) {
    $SdkRoot = Join-Path $toolsRoot 'sdk'
    if (-not (Test-Path -LiteralPath (Join-Path $SdkRoot 'platforms/android-35/android.jar'))) {
        if ($env:ANDROID_HOME) { $SdkRoot = $env:ANDROID_HOME }
        elseif ($env:ANDROID_SDK_ROOT) { $SdkRoot = $env:ANDROID_SDK_ROOT }
    }
}
if (-not (Test-Path -LiteralPath (Join-Path $SdkRoot 'platforms/android-35/android.jar'))) {
    throw 'Android SDK API 35 is required. Use the project-local SDK or pass -SdkRoot.'
}

$env:JAVA_HOME = $JavaHome
$env:ANDROID_HOME = $SdkRoot
$env:ANDROID_SDK_ROOT = $SdkRoot
$env:ANDROID_USER_HOME = Join-Path $toolsRoot 'android-user'
$env:GRADLE_USER_HOME = Join-Path $toolsRoot 'gradle-home'
New-Item -ItemType Directory -Path $env:ANDROID_USER_HOME, $env:GRADLE_USER_HOME -Force | Out-Null

$signingDir = Join-Path $toolsRoot 'signing'
$keyStore = Join-Path $signingDir 'yingyu-tv-debug.jks'
if (-not (Test-Path -LiteralPath $keyStore)) {
    New-Item -ItemType Directory -Path $signingDir -Force | Out-Null
    & (Join-Path $JavaHome 'bin/keytool.exe') -genkeypair -noprompt -keystore $keyStore -storetype JKS -storepass android -keypass android -alias yingyu-tv-debug -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Yingyu TV Local Debug,O=Yingyu,C=CN'
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the local debug signing key.' }
}

$gradle = Join-Path $toolsRoot 'gradle-8.11.1/bin/gradle.bat'
if (-not (Test-Path -LiteralPath $gradle)) { $gradle = Join-Path $PSScriptRoot 'gradlew.bat' }
& $gradle --no-daemon --console=plain -p $PSScriptRoot @Tasks
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$releaseRequested = @($Tasks | Where-Object { $_ -match '(^|:)(assembleRelease|assemble|build)$' }).Count -gt 0
$debugRequested = @($Tasks | Where-Object { $_ -match '(^|:)assembleDebug$' }).Count -gt 0
$variant = if ($releaseRequested) { 'release' } else { 'debug' }
$apk = Join-Path $PSScriptRoot "app/build/outputs/apk/$variant/app-$variant.apk"
if (($releaseRequested -or $debugRequested) -and (Test-Path -LiteralPath $apk)) {
    $signer = Join-Path $SdkRoot 'build-tools/35.0.0/apksigner.bat'
    & $signer verify --verbose --print-certs $apk
    if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
    $destination = Join-Path $projectRoot 'dist'
    New-Item -ItemType Directory -Path $destination -Force | Out-Null
    $target = Join-Path $destination $(if ($releaseRequested) { 'Yingyu-TV-1.0.0.apk' } else { 'Yingyu-TV-debug.apk' })
    Copy-Item -LiteralPath $apk -Destination $target -Force
    Write-Output "APK: $target"
    Get-FileHash -LiteralPath $target -Algorithm SHA256 | Select-Object Hash
}
