[CmdletBinding()]
param(
    [int]$Port = 3000,
    [switch]$NoBrowser,
    [switch]$Restart,
    [switch]$NoPopup
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $PSScriptRoot
$WebAppDir = Join-Path $RootDir "webapp"
$DataDir = Join-Path $WebAppDir "data"
$PidPath = Join-Path $DataDir "studio.pid"
$StdoutPath = Join-Path $DataDir "studio.log"
$StderrPath = Join-Path $DataDir "studio-error.log"
$StudioUrl = "http://127.0.0.1:$Port"

function Test-StudioReady {
    try {
        $response = Invoke-WebRequest -Uri "$StudioUrl/api/system" -UseBasicParsing -TimeoutSec 2
        return ($response.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Show-LauncherError([string]$Message) {
    if ($NoPopup) {
        Write-Error $Message
        return
    }
    try {
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show(
            $Message,
            "ComfyUI Studio Launcher",
            [System.Windows.Forms.MessageBoxButtons]::OK,
            [System.Windows.Forms.MessageBoxIcon]::Error
        ) | Out-Null
    } catch {
        Write-Error $Message
    }
}

try {
    if (-not $Restart -and (Test-StudioReady)) {
        if (-not $NoBrowser) {
            Start-Process $StudioUrl
        }
        exit 0
    }

    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

    if ($Restart) {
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
    }

    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        throw "Node.js (node.exe) was not found in PATH. Please install Node.js 20+."
    }

    Remove-Item $StdoutPath, $StderrPath -Force -ErrorAction SilentlyContinue
    $env:NODE_USE_ENV_PROXY = "1"
    $process = Start-Process `
        -FilePath $nodeCmd.Source `
        -ArgumentList "--use-env-proxy", "server.js" `
        -WorkingDirectory $WebAppDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $StdoutPath `
        -RedirectStandardError $StderrPath `
        -PassThru

    Set-Content -Path $PidPath -Value $process.Id -Encoding ascii

    $ready = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if ($process.HasExited) {
            break
        }
        if (Test-StudioReady) {
            $ready = $true
            break
        }
        Start-Sleep -Milliseconds 250
    }

    if (-not $ready) {
        $errorText = if (Test-Path $StderrPath) { (Get-Content $StderrPath -Raw).Trim() } else { "" }
        throw "ComfyUI Studio failed to start on $StudioUrl.`n`n$errorText`n`nCheck log: $StderrPath"
    }

    if (-not $NoBrowser) {
        Start-Process $StudioUrl
    }

    $action = if ($Restart) { "restarted" } else { "started" }
    Write-Host "ComfyUI Studio $action successfully (PID $($process.Id))."
    Write-Host $StudioUrl
} catch {
    Show-LauncherError $_.Exception.Message
    exit 1
}
