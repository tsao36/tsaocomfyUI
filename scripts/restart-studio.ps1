[CmdletBinding()]
param(
    [int]$Port = 3000,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$launcherPath = Join-Path $PSScriptRoot "launch-studio.ps1"

$params = @{
    Port    = $Port
    Restart = $true
    NoPopup = $true
}
if ($NoBrowser) {
    $params.NoBrowser = $true
}

& $launcherPath @params
exit $LASTEXITCODE
