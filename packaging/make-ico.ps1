# Generate packaging/anyplane.ico (multi-size PNG-ico, Vista+; used by shortcuts).
# One-off dev action; the artifact is committed. Re-run when the source icon changes.
# Usage: powershell -NoProfile -File packaging/make-ico.ps1
Add-Type -AssemblyName System.Drawing

$src = [System.Drawing.Bitmap]::FromFile((Join-Path $PSScriptRoot '..\site\icon-512.png'))
$sizes = 256, 48, 32, 16
$pngs = @()
foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($src, 0, 0, $s, $s)
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngs += , $ms.ToArray()
  $g.Dispose(); $bmp.Dispose(); $ms.Dispose()
}

# ICO container: 6-byte header + 16-byte directory per entry + PNG payload (size byte 0 = 256)
$out = Join-Path $PSScriptRoot 'anyplane.ico'
$fs = [System.IO.File]::Create($out)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $sz = $sizes[$i]
  $bw.Write([byte]($sz % 256))  # width (0 means 256)
  $bw.Write([byte]($sz % 256))  # height
  $bw.Write([byte]0)            # palette
  $bw.Write([byte]0)            # reserved
  $bw.Write([uint16]1)          # planes
  $bw.Write([uint16]32)         # bpp
  $bw.Write([uint32]$pngs[$i].Length)
  $bw.Write([uint32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $bw.Write($p) }
$bw.Flush(); $fs.Close()

Write-Host "[make-ico] wrote $out ($($sizes -join '/')) px, $((Get-Item $out).Length) bytes"
