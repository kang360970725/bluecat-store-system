#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [string]$SettingsPath = (Join-Path $PSScriptRoot 'update-settings.json'),
    [ValidateRange(0, 23)][int]$MaintenanceHourLocal
)

$ErrorActionPreference = 'Stop'
$name = 'BlueCatWindowsTerminal'
if (-not [Environment]::Is64BitProcess) { throw 'Use 64-bit Windows PowerShell.' }

$settings = (Get-Content -LiteralPath $SettingsPath -Raw -Encoding UTF8 | ConvertFrom-Json).updates
$manifest = [Uri]::new([string]$settings.manifestUrl, [UriKind]::Absolute)
if ($manifest.Scheme -ne 'https' -or $manifest.UserInfo -or $manifest.Query -or $manifest.Fragment) {
    throw 'The update manifest must use HTTPS without credentials, query or fragment.'
}
$key = [string]$settings.publicKey
if ([Convert]::FromBase64String($key).Length -ne 32) { throw 'The update public key is invalid.' }
if (-not $PSBoundParameters.ContainsKey('MaintenanceHourLocal')) {
    if ($null -eq $settings.maintenanceHourLocal) { throw 'The settings file must specify a maintenance hour.' }
    $MaintenanceHourLocal = [int]$settings.maintenanceHourLocal
}
if ($MaintenanceHourLocal -lt 0 -or $MaintenanceHourLocal -gt 23) { throw 'The maintenance hour must be 0 through 23.' }

$root = Join-Path $env:ProgramFiles 'BlueCatWindowsTerminal'
$binary = Join-Path $root 'bluecat-terminal.exe'
$configPath = Join-Path $root 'config.json'
foreach ($item in @($root, $binary, $configPath)) {
    if ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'The terminal installation contains an unexpected linked path.'
    }
}
$version = $null
$versionText = & $binary version
if ($LASTEXITCODE -ne 0 -or -not [Version]::TryParse(([string]$versionText).Trim(), [ref]$version) -or $version -lt [Version]'0.5.0') {
    throw 'Install the current BlueCat terminal EXE before enabling its update channel.'
}

try {
    $config = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {
    throw 'The current terminal configuration could not be read.'
}
if (-not $config.seat -or -not $config.management.token -or -not $config.management.ingestUrl) {
    throw 'Pair the terminal with its seat before enabling updates.'
}
if (($config.updates.manifestUrl -and $config.updates.manifestUrl -ne $manifest.AbsoluteUri) -or
    ($config.updates.publicKey -and $config.updates.publicKey -cne $key)) {
    throw 'This terminal already trusts a different update channel. Ask the system administrator to review it.'
}

$encoding = [Text.UTF8Encoding]::new($false)
$web = Invoke-WebRequest -UseBasicParsing -Uri $manifest -MaximumRedirection 0 -TimeoutSec 15
$envelope = $web.Content | ConvertFrom-Json
if ($web.StatusCode -ne 200 -or -not $envelope.payload -or
    [Convert]::FromBase64String([string]$envelope.signature).Length -ne 64) {
    throw 'The update channel is not serving a signed release manifest.'
}

$service = Get-Service -Name $name
if ($service.Status -ne 'Running' -and $service.Status -ne 'Stopped') {
    throw 'Wait for the terminal service to finish changing state and run this command again.'
}
if ($service.Status -eq 'Running' -and $config.updates.manifestUrl -eq $manifest.AbsoluteUri -and
    $config.updates.publicKey -ceq $key -and $config.updates.maintenanceHourLocal -eq $MaintenanceHourLocal) {
    Write-Output 'The selected terminal update channel is already enabled.'
    return
}

$wasRunning = $service.Status -eq 'Running'
$config | Add-Member -Force -NotePropertyName updates -NotePropertyValue ([PSCustomObject]@{
    manifestUrl = $manifest.AbsoluteUri
    publicKey = $key
    maintenanceHourLocal = $MaintenanceHourLocal
})
$operation = [Guid]::NewGuid().ToString('N')
$temp = Join-Path $root ".$operation.update-config.tmp"
$backup = Join-Path $root ".$operation.update-config.backup"
$failed = Join-Path $root ".$operation.update-config.failed"
$timeout = [TimeSpan]::FromSeconds(20)
try {
    [IO.File]::WriteAllText($temp, ($config | ConvertTo-Json -Depth 32), $encoding)
    if ($wasRunning) {
        $service.Stop()
        $service.WaitForStatus('Stopped', $timeout)
    }
    [IO.File]::Replace($temp, $configPath, $backup)
    $service.Start()
    $service.WaitForStatus('Running', $timeout)
    Start-Sleep -Seconds 2
    $service.Refresh()
    if ($service.Status -ne 'Running') { throw 'The terminal service did not remain running.' }
} catch {
    $service.Refresh()
    if (Test-Path -LiteralPath $backup) {
        if ($service.Status -eq 'Running') {
            $service.Stop()
            $service.WaitForStatus('Stopped', $timeout)
        }
        [IO.File]::Replace($backup, $configPath, $failed)
        [IO.File]::Delete($failed)
    }
    $service.Refresh()
    if ($wasRunning -and $service.Status -eq 'Stopped') {
        $service.Start()
        $service.WaitForStatus('Running', $timeout)
    }
    throw 'Could not enable the terminal update channel. Original settings restored if a replacement was attempted.'
} finally {
    if (Test-Path -LiteralPath $temp) { [IO.File]::Delete($temp) }
}
if (Test-Path -LiteralPath $backup) { [IO.File]::Delete($backup) }
Write-Output ('Update channel enabled. Maintenance begins at {0:D2}:00 local time.' -f $MaintenanceHourLocal)
