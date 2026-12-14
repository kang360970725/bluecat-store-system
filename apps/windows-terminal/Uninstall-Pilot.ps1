#Requires -Version 5.1
#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'
$name = 'BlueCatWindowsTerminal'
$service = Get-Service -Name $name -ErrorAction SilentlyContinue
if ($service) {
    Stop-Service -Name $name
    $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(20))
    $service.Dispose()
    & (Join-Path $env:SystemRoot 'System32\sc.exe') delete $name
    if ($LASTEXITCODE -ne 0) { throw 'Could not remove the BlueCat terminal service.' }
}
Write-Output 'Pilot service removed. Configuration and diagnostic files are preserved.'
