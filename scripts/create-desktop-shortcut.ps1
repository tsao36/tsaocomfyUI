[CmdletBinding()]
param(
    [string]$ShortcutName = "ComfyUI Studio"
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $PSScriptRoot
$LauncherVbs = Join-Path $RootDir "launch-studio.vbs"
$IconPath = Join-Path $RootDir "assets\comfy-studio.ico"
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $DesktopDir "$ShortcutName.lnk"

if (-not (Test-Path $LauncherVbs)) {
    throw "Launcher not found: $LauncherVbs"
}
if (-not (Test-Path $IconPath)) {
    throw "Icon not found: $IconPath"
}

$wscriptPath = Join-Path $env:SystemRoot "System32\wscript.exe"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($ShortcutPath)
$shortcut.TargetPath = $wscriptPath
$shortcut.Arguments = "//nologo `"$LauncherVbs`""
$shortcut.WorkingDirectory = $RootDir
$shortcut.IconLocation = "$IconPath,0"
$shortcut.Description = "Launch ComfyUI Studio"
$shortcut.WindowStyle = 1
$shortcut.Save()

# Notify Windows Explorer to refresh the desktop icon immediately
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ShellNotify {
    [DllImport("shell32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@ -ErrorAction SilentlyContinue
[ShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Host "Created desktop shortcut: $ShortcutPath"
Write-Host "Icon: $IconPath"
