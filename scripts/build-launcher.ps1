param(
    [string]$OutputExe = ''
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $OutputExe) {
    $OutputExe = Join-Path $projectRoot '启动播放器.exe'
}

$iconPath = Join-Path $PSScriptRoot 'yingyu.ico'
$sourcePath = Join-Path $PSScriptRoot 'YingyuLauncher.cs'

Add-Type -AssemblyName System.Drawing

function New-RoundedRectPath {
    param([float]$Size, [float]$Radius)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $Radius * 2.0
    $path.AddArc(0, 0, $d, $d, 180, 90)
    $path.AddArc($Size - $d, 0, $d, $d, 270, 90)
    $path.AddArc($Size - $d, $Size - $d, $d, $d, 0, 90)
    $path.AddArc(0, $Size - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function New-BrandIconDibBytes {
    param([int]$Size)
    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
            $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
            $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $g.Clear([System.Drawing.Color]::Transparent)

            $scale = [float]$Size / 64.0
            $bgColor = [System.Drawing.Color]::FromArgb(255, 181, 235, 206) # #b5ebce
            $fgColor = [System.Drawing.Color]::FromArgb(255, 20, 37, 28)    # #14251c

            # Outer rounded square matching public/assets/favicon.svg (rx=19 on 64x64)
            $bgPath = New-RoundedRectPath -Size ([float]$Size) -Radius (19.0 * $scale)
            $bgBrush = New-Object System.Drawing.SolidBrush($bgColor)
            try {
                $g.FillPath($bgBrush, $bgPath)
            } finally {
                $bgBrush.Dispose()
                $bgPath.Dispose()
            }

            # Left vertical bar (x=15, y=20..44, stroke-width=3, round cap)
            $barPen = New-Object System.Drawing.Pen($fgColor, [Math]::Max(1.2, 3.0 * $scale))
            $barPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
            $barPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
            try {
                $g.DrawLine($barPen, [float](15.0 * $scale), [float](20.0 * $scale), [float](15.0 * $scale), [float](44.0 * $scale))
            } finally {
                $barPen.Dispose()
            }

            # Rounded play triangle matching M25 17 46 30a2.4 2.4 0 0 1 0 4L25 47a2 2 0 0 1-3-2V19a2 2 0 0 1 3-2Z
            $triPath = New-Object System.Drawing.Drawing2D.GraphicsPath
            $pts = [System.Drawing.PointF[]]@(
                (New-Object System.Drawing.PointF([float](23.0 * $scale), [float](17.6 * $scale))),
                (New-Object System.Drawing.PointF([float](46.4 * $scale), [float](32.0 * $scale))),
                (New-Object System.Drawing.PointF([float](23.0 * $scale), [float](46.4 * $scale)))
            )
            $triPath.AddPolygon($pts)
            $fgBrush = New-Object System.Drawing.SolidBrush($fgColor)
            $triPen = New-Object System.Drawing.Pen($fgColor, [Math]::Max(1.0, 2.2 * $scale))
            $triPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
            try {
                $g.FillPath($fgBrush, $triPath)
                $g.DrawPath($triPen, $triPath)
            } finally {
                $triPen.Dispose()
                $fgBrush.Dispose()
                $triPath.Dispose()
            }
        } finally {
            $g.Dispose()
        }

        $xorBytes = $Size * $Size * 4
        $andRowBytes = [int]([Math]::Ceiling($Size / 32.0) * 4)
        $andBytes = $andRowBytes * $Size

        $ms = New-Object System.IO.MemoryStream
        $bw = New-Object System.IO.BinaryWriter($ms)
        try {
            # BITMAPINFOHEADER (40 bytes)
            $bw.Write([UInt32]40)           # biSize
            $bw.Write([Int32]$Size)         # biWidth
            $bw.Write([Int32]($Size * 2))   # biHeight (XOR + AND)
            $bw.Write([UInt16]1)            # biPlanes
            $bw.Write([UInt16]32)           # biBitCount
            $bw.Write([UInt32]0)            # biCompression = BI_RGB
            $bw.Write([UInt32]$xorBytes)    # biSizeImage
            $bw.Write([Int32]0)             # biXPelsPerMeter
            $bw.Write([Int32]0)             # biYPelsPerMeter
            $bw.Write([UInt32]0)            # biClrUsed
            $bw.Write([UInt32]0)            # biClrImportant

            # XOR pixel data (bottom-up BGRA)
            $rect = New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)
            $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
            try {
                $row = New-Object byte[] ($Size * 4)
                $andMask = New-Object byte[] $andBytes
                for ($y = $Size - 1; $y -ge 0; $y--) {
                    $ptr = [IntPtr]::Add($data.Scan0, $y * $data.Stride)
                    [System.Runtime.InteropServices.Marshal]::Copy($ptr, $row, 0, $row.Length)
                    $bw.Write($row)
                    $andRowOffset = ($Size - 1 - $y) * $andRowBytes
                    for ($x = 0; $x -lt $Size; $x++) {
                        if ($row[$x * 4 + 3] -eq 0) {
                            $byteIdx = $andRowOffset + [int][Math]::Floor($x / 8)
                            $bitMask = 1 -shl (7 - ($x % 8))
                            $andMask[$byteIdx] = $andMask[$byteIdx] -bor $bitMask
                        }
                    }
                }
                $bw.Write($andMask)
            } finally {
                $bmp.UnlockBits($data)
            }

            $bw.Flush()
            return ,([byte[]]$ms.ToArray())
        } finally {
            $bw.Dispose()
            $ms.Dispose()
        }
    } finally {
        $bmp.Dispose()
    }
}

function Write-MultiSizeIco {
    param([string]$Path, [int[]]$Sizes)
    $frames = @()
    foreach ($sz in $Sizes) {
        $frames += [pscustomobject]@{
            Size = $sz
            Bytes = (New-BrandIconDibBytes -Size $sz)
        }
    }

    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
    $bw = New-Object System.IO.BinaryWriter($fs)
    try {
        # ICONDIR: reserved(2)=0, type(2)=1, count(2)
        $bw.Write([UInt16]0)
        $bw.Write([UInt16]1)
        $bw.Write([UInt16]$frames.Count)

        $offset = 6 + (16 * $frames.Count)
        foreach ($frame in $frames) {
            $dim = if ($frame.Size -ge 256) { [byte]0 } else { [byte]$frame.Size }
            $bw.Write($dim)                          # bWidth
            $bw.Write($dim)                          # bHeight
            $bw.Write([byte]0)                       # bColorCount
            $bw.Write([byte]0)                       # bReserved
            $bw.Write([UInt16]1)                     # wPlanes
            $bw.Write([UInt16]32)                    # wBitCount
            $bw.Write([UInt32]$frame.Bytes.Length)   # dwBytesInRes
            $bw.Write([UInt32]$offset)               # dwImageOffset
            $offset += $frame.Bytes.Length
        }

        foreach ($frame in $frames) {
            $bw.Write([byte[]]$frame.Bytes)
        }
    } finally {
        $bw.Dispose()
        $fs.Dispose()
    }
}

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $csc)) {
    throw 'Could not locate .NET Framework csc.exe compiler.'
}

Write-MultiSizeIco -Path $iconPath -Sizes @(16, 24, 32, 48, 64, 128, 256)

& $csc /nologo /utf8output /codepage:65001 /target:winexe /optimize+ `
    /r:System.dll /r:System.Windows.Forms.dll `
    "/win32icon:$iconPath" `
    "/out:$OutputExe" `
    $sourcePath

if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

$info = [pscustomobject]@{
    icon = $iconPath
    iconBytes = (Get-Item -LiteralPath $iconPath).Length
    exe = $OutputExe
    exeBytes = (Get-Item -LiteralPath $OutputExe).Length
}
$info | ConvertTo-Json
