$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$IsWindows) {
  throw 'This test installs Waypoint and requires a disposable GitHub Windows runner.'
}
$app = Join-Path $env:LOCALAPPDATA 'Programs\waypoint\Waypoint.exe'
$profileRoot = Join-Path $env:APPDATA 'Waypoint'
if ((Test-Path -LiteralPath $app) -or (Test-Path -LiteralPath $profileRoot)) {
  throw 'Expected a clean Windows runner.'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
function Install-WaypointFixture([string]$directory, [string]$expected) {
  $installer = Resolve-Path -LiteralPath "$directory/Waypoint-$expected-win-x64.exe"
  $result = Start-Process -FilePath $installer.Path -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
  if ($result.ExitCode -ne 0) { throw "Installation failed with exit code $($result.ExitCode)" }
  $archive = Join-Path (Split-Path $app) 'resources\app.asar'
  $actual = node -e "console.log(JSON.parse(require('@electron/asar').extractFile(process.argv[1], 'package.json')).version)" $archive
  if ($actual -ne $expected) { throw "Expected $expected but found $actual" }
  Write-Output "Installed Waypoint $actual"
}
npx --no-install electron-builder --win --x64 --publish never --config.extraMetadata.version=0.0.1 --config.directories.output=baseline
if ($LASTEXITCODE -ne 0) { throw 'Baseline build failed.' }
Install-WaypointFixture baseline '0.0.1'
node scripts/desktop.mjs --smoke $app
if ($LASTEXITCODE -ne 0) { throw 'Baseline launch failed.' }
$data = Join-Path $profileRoot 'data'
New-Item -ItemType Directory -Path $data -Force | Out-Null
$records = @{
  'data\organization.json' = '{"name":"Upgrade Test","key":"UPG","ceoName":"CEO"}'
  'data\user.json' = '{"name":"Upgrade Test","about":""}'
  'desktop.json' = '{"background":false,"notifications":false,"minimize":true}'
  'runtime-settings.json' = '{"live":false}'
}
foreach ($key in $records.Keys) {
  Set-Content -LiteralPath (Join-Path $profileRoot $key) -Value $records[$key] -NoNewline
}
Install-WaypointFixture release $version
foreach ($key in $records.Keys) {
  if ((Get-Content -LiteralPath (Join-Path $profileRoot $key) -Raw) -cne $records[$key]) {
    throw "Upgrade changed $key"
  }
}
node scripts/desktop.mjs --smoke $app
if ($LASTEXITCODE -ne 0) { throw 'Upgraded launch failed.' }
Write-Output 'Windows upgrade preserved workspace and desktop settings.'
