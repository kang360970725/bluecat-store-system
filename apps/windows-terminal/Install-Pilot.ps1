#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Seat,
    [string]$PublicProbe = '',
    [string]$ManagementIngestUrl = '',
    [string]$ManifestUrl = '',
    [string]$UpdatePublicKey = '',
    [ValidateRange(0, 23)][int]$MaintenanceHourLocal = 7
)

$ErrorActionPreference = 'Stop'
if (-not [Environment]::Is64BitOperatingSystem -or -not [Environment]::Is64BitProcess -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
    throw 'Run this script in 64-bit Windows PowerShell on a Windows x64 pilot machine.'
}
$name = 'BlueCatWindowsTerminal'
$root = Join-Path $env:ProgramFiles 'BlueCatWindowsTerminal'
$binary = Join-Path $root 'bluecat-terminal.exe'
$source = Join-Path $PSScriptRoot 'bluecat-terminal.exe'
if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw 'Pilot executable is missing.' }
if (Test-Path -LiteralPath $root) { throw 'The installation directory already exists. Preserve any pilot data before reinstalling.' }
if (Get-Service -Name $name -ErrorAction SilentlyContinue) { throw 'The BlueCat terminal service already exists.' }
if ([bool]$ManifestUrl -ne [bool]$UpdatePublicKey) { throw 'An update URL and release public key must be supplied together.' }

New-Item -ItemType Directory -Path $root | Out-Null
# Exclude ordinary desktop users from writing executable and update state.
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetAccessRuleProtection($true, $false)
foreach ($sid in @('S-1-5-18', 'S-1-5-32-544')) {
    $identity = [System.Security.Principal.SecurityIdentifier]::new($sid)
    $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
        $identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'
    )
    $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $root -AclObject $acl
Copy-Item -LiteralPath $source -Destination $binary
foreach ($frameFile in @('PresentMon.exe', 'PresentMon-LICENSE.txt')) {
    $frameSource = Join-Path $PSScriptRoot $frameFile
    if (Test-Path -LiteralPath $frameSource -PathType Leaf) {
        Copy-Item -LiteralPath $frameSource -Destination (Join-Path $root $frameFile)
    }
}
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'config.example.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$config.seat = $Seat
$config.publicProbe = $PublicProbe
if ($ManagementIngestUrl) {
    $credential = Read-Host 'Management pairing credential' -AsSecureString
    $credentialPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential)
    try {
        $config.management.ingestUrl = $ManagementIngestUrl
        $config.management.token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($credentialPointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($credentialPointer)
        $credential.Dispose()
    }
}
$config.updates.manifestUrl = $ManifestUrl
$config.updates.publicKey = $UpdatePublicKey
$config.updates.maintenanceHourLocal = $MaintenanceHourLocal
[IO.File]::WriteAllText(
    (Join-Path $root 'config.json'),
    ($config | ConvertTo-Json -Depth 8),
    [Text.UTF8Encoding]::new($false)
)
& $binary once $root
if ($LASTEXITCODE -ne 0) { throw 'Terminal preflight failed. Windows service was not created.' }

$binaryPath = '"{0}" service "{1}"' -f $binary, $root
New-Service -Name $name -BinaryPathName $binaryPath -DisplayName 'BlueCat Windows Terminal' -StartupType Automatic | Out-Null
Start-Service -Name $name
(Get-Service -Name $name).WaitForStatus('Running', [TimeSpan]::FromSeconds(20))
$latest = $null
for ($i = 0; $i -lt 20; $i++) {
    $latest = Get-ChildItem -LiteralPath (Join-Path $root 'telemetry') -Filter '*.jsonl' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($latest -and $latest.Length -gt 0) { break }
    Start-Sleep -Seconds 1
}
if (-not $latest -or $latest.Length -eq 0) {
    Stop-Service -Name $name -ErrorAction SilentlyContinue
    throw "No telemetry was written. Inspect the service event log in $root."
}
Write-Output "BlueCat terminal service started. Pilot data: $root"
