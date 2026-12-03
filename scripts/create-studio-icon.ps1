[CmdletBinding()]
param(
    [string]$OutputPath = (Join-Path (Split-Path -Parent $PSScriptRoot) "assets\comfy-studio.ico")
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$size = 256
$bitmap = New-Object System.Drawing.Bitmap($size, $size)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

function New-RoundedPath([float]$x, [float]$y, [float]$width, [float]$height, [float]$radius) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $diameter = $radius * 2
    $path.AddArc($x, $y, $diameter, $diameter, 180, 90)
    $path.AddArc($x + $width - $diameter, $y, $diameter, $diameter, 270, 90)
    $path.AddArc($x + $width - $diameter, $y + $height - $diameter, $diameter, $diameter, 0, 90)
    $path.AddArc($x, $y + $height - $diameter, $diameter, $diameter, 90, 90)
    $path.CloseFigure()
    return $path
}

$background = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Rectangle(0, 0, $size, $size)),
    [System.Drawing.Color]::FromArgb(12, 18, 31),
    [System.Drawing.Color]::FromArgb(39, 19, 57),
    45
)
$tile = New-RoundedPath 8 8 240 240 48
$graphics.FillPath($background, $tile)

$outlinePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(91, 226, 255), 8)
$chip = New-RoundedPath 51 51 154 154 30
$graphics.FillPath((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(18, 27, 43))), $chip)
$graphics.DrawPath($outlinePen, $chip)

$pins = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 68, 171))
for ($offset = 72; $offset -le 184; $offset += 28) {
    $graphics.FillRectangle($pins, ($offset - 7), 34, 14, 22)
    $graphics.FillRectangle($pins, ($offset - 7), 200, 14, 22)
    $graphics.FillRectangle($pins, 34, ($offset - 7), 22, 14)
    $graphics.FillRectangle($pins, 200, ($offset - 7), 22, 14)
}

$glowBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(35, 91, 226, 255))
$graphics.FillEllipse($glowBrush, 61, 61, 134, 134)

$font = New-Object System.Drawing.Font("Segoe UI", 56, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$textFormat = New-Object System.Drawing.StringFormat
$textFormat.Alignment = [System.Drawing.StringAlignment]::Center
$textFormat.LineAlignment = [System.Drawing.StringAlignment]::Center
$graphics.DrawString("AI", $font, $textBrush, (New-Object System.Drawing.RectangleF(54, 58, 148, 134)), $textFormat)

$bolt = @(
    [System.Drawing.PointF]::new(171, 78),
    [System.Drawing.PointF]::new(133, 126),
    [System.Drawing.PointF]::new(160, 126),
    [System.Drawing.PointF]::new(145, 175),
    [System.Drawing.PointF]::new(193, 112),
    [System.Drawing.PointF]::new(165, 112)
)
$boltBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 210, 72))
$graphics.FillPolygon($boltBrush, $bolt)

$pngStream = New-Object System.IO.MemoryStream
$bitmap.Save($pngStream, [System.Drawing.Imaging.ImageFormat]::Png)
$pngBytes = $pngStream.ToArray()

$outputDir = Split-Path -Parent $OutputPath
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
$iconStream = [System.IO.File]::Open($OutputPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$writer = New-Object System.IO.BinaryWriter($iconStream)
try {
    $writer.Write([UInt16]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]1)
    $writer.Write([byte]0)
    $writer.Write([byte]0)
    $writer.Write([byte]0)
    $writer.Write([byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$pngBytes.Length)
    $writer.Write([UInt32]22)
    $writer.Write($pngBytes)
} finally {
    $writer.Dispose()
    $iconStream.Dispose()
}

$graphics.Dispose()
$bitmap.Dispose()
$background.Dispose()
$outlinePen.Dispose()
$pins.Dispose()
$glowBrush.Dispose()
$textBrush.Dispose()
$font.Dispose()
$textFormat.Dispose()
$boltBrush.Dispose()
$tile.Dispose()
$chip.Dispose()
$pngStream.Dispose()

Write-Host "Created $OutputPath"
