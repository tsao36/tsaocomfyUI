[CmdletBinding()]
param(
    [int]$Port = 3000,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $PSScriptRoot
$WebAppDir = Join-Path $RootDir "webapp"
$DataDir = Join-Path $WebAppDir "data"
$PidPath = Join-Path $DataDir "studio.pid"
$StdoutPath = Join-Path $DataDir "studio.log"
$StderrPath = Join-Path $DataDir "studio-error.log"
$StudioUrl = "http://127.0.0.1:$Port"

New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

if (Test-Path $PidPath) {
    $recordedPid = Get-Content $PidPath -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($recordedPid -as [int]) {
        Stop-Process -Id ([int]$recordedPid) -Force -ErrorAction SilentlyContinue
    }
}

$listeningPids = @(
    Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
)
foreach ($processId in $listeningPids) {
    Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
}

$studioProcesses = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match 'server\.js' -and $_.CommandLine -match [regex]::Escape($WebAppDir) }
foreach ($process in $studioProcesses) {
    Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
}

for ($attempt = 0; $attempt -lt 20; $attempt++) {
    if (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) {
        break
    }
    Start-Sleep -Milliseconds 250
}

Remove-Item $StdoutPath, $StderrPath -Force -ErrorAction SilentlyContinue
$env:NODE_USE_ENV_PROXY = "1"
$process = Start-Process `
    -FilePath "node.exe" `
    -ArgumentList "--use-env-proxy", "server.js" `
    -WorkingDirectory $WebAppDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $StdoutPath `
    -RedirectStandardError $StderrPath `
    -PassThru

Set-Content -Path $PidPath -Value $process.Id -Encoding ascii

$ready = $false
for ($attempt = 0; $attempt -lt 40; $attempt++) {
    if ($process.HasExited) {
        break
    }
    try {
        $response = Invoke-WebRequest -Uri "$StudioUrl/api/system" -UseBasicParsing -TimeoutSec 2
        if ($response.StatusCode -eq 200) {
            $ready = $true
            break
        }
    } catch {
        Start-Sleep -Milliseconds 250
    }
}

if (-not $ready) {
    $errorText = if (Test-Path $StderrPath) { Get-Content $StderrPath -Raw } else { "" }
    throw "Studio failed to start. $errorText"
}

if (-not $NoBrowser) {
    Start-Process $StudioUrl
}

Write-Host "ComfyUI Studio restarted successfully (PID $($process.Id))."
Write-Host $StudioUrl
