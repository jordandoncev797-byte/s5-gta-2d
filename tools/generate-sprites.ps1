# Vela Vice sprite generator (Windows PowerShell 5.1 + System.Drawing).
# Draws every sprite at its NATIVE on-screen size so the Xiaomi Watch S5 never has to scale images.
# Output: src/common/sprites/*.png  (cars in 4 orientations, characters, props, roof details, lanes, pickups)
param([string]$Out = (Join-Path $PSScriptRoot '..\src\common\sprites'))

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Out | Out-Null
Get-ChildItem $Out -Filter *.png -ErrorAction SilentlyContinue | Remove-Item -Force

function C([string]$hex, [int]$a = 255) {
  $h = $hex.TrimStart('#')
  return [System.Drawing.Color]::FromArgb($a, [Convert]::ToInt32($h.Substring(0, 2), 16), [Convert]::ToInt32($h.Substring(2, 2), 16), [Convert]::ToInt32($h.Substring(4, 2), 16))
}
function Shade([System.Drawing.Color]$c, [double]$f) {
  $r = [Math]::Max(0, [Math]::Min(255, [int]($c.R * $f)))
  $g = [Math]::Max(0, [Math]::Min(255, [int]($c.G * $f)))
  $b = [Math]::Max(0, [Math]::Min(255, [int]($c.B * $f)))
  return [System.Drawing.Color]::FromArgb($c.A, $r, $g, $b)
}
function NewCanvas([int]$w, [int]$h) {
  $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
  $g.Clear([System.Drawing.Color]::Transparent)
  return @($bmp, $g)
}
function Rect($g, $col, [double]$x, [double]$y, [double]$w, [double]$h) {
  $b = New-Object System.Drawing.SolidBrush($col); $g.FillRectangle($b, [single]$x, [single]$y, [single]$w, [single]$h); $b.Dispose()
}
function Ell($g, $col, [double]$x, [double]$y, [double]$w, [double]$h) {
  $b = New-Object System.Drawing.SolidBrush($col); $g.FillEllipse($b, [single]$x, [single]$y, [single]$w, [single]$h); $b.Dispose()
}
function RingE($g, $col, [double]$width, [double]$x, [double]$y, [double]$w, [double]$h) {
  $p = New-Object System.Drawing.Pen($col, [single]$width); $g.DrawEllipse($p, [single]$x, [single]$y, [single]$w, [single]$h); $p.Dispose()
}
function Line($g, $col, [double]$width, [double]$x1, [double]$y1, [double]$x2, [double]$y2) {
  $p = New-Object System.Drawing.Pen($col, [single]$width); $g.DrawLine($p, [single]$x1, [single]$y1, [single]$x2, [single]$y2); $p.Dispose()
}
function RRectPath([double]$x, [double]$y, [double]$w, [double]$h, [double]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = [single]([Math]::Max(0.5, $r * 2))
  $p.AddArc([single]$x, [single]$y, $d, $d, 180, 90)
  $p.AddArc([single]($x + $w - $d), [single]$y, $d, $d, 270, 90)
  $p.AddArc([single]($x + $w - $d), [single]($y + $h - $d), $d, $d, 0, 90)
  $p.AddArc([single]$x, [single]($y + $h - $d), $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}
function RRect($g, $col, [double]$x, [double]$y, [double]$w, [double]$h, [double]$r) {
  $p = RRectPath $x $y $w $h $r; $b = New-Object System.Drawing.SolidBrush($col); $g.FillPath($b, $p); $b.Dispose(); $p.Dispose()
}
function RRectStroke($g, $col, [double]$width, [double]$x, [double]$y, [double]$w, [double]$h, [double]$r) {
  $p = RRectPath $x $y $w $h $r; $pen = New-Object System.Drawing.Pen($col, [single]$width); $g.DrawPath($pen, $p); $pen.Dispose(); $p.Dispose()
}
function Poly($g, $col, [double[]]$pts) {
  $arr = New-Object 'System.Drawing.PointF[]' ($pts.Length / 2)
  for ($i = 0; $i -lt $arr.Length; $i++) { $arr[$i] = New-Object System.Drawing.PointF([single]$pts[$i * 2], [single]$pts[$i * 2 + 1]) }
  $b = New-Object System.Drawing.SolidBrush($col); $g.FillPolygon($b, $arr); $b.Dispose()
}
function Save($bmp, [string]$name) { $bmp.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png) }
function SaveRotations($bmp, [string]$base) {
  Save $bmp "${base}_e"
  $s = $bmp.Clone(); $s.RotateFlip([System.Drawing.RotateFlipType]::Rotate90FlipNone); Save $s "${base}_s"; $s.Dispose()
  $w = $bmp.Clone(); $w.RotateFlip([System.Drawing.RotateFlipType]::Rotate180FlipNone); Save $w "${base}_w"; $w.Dispose()
  $n = $bmp.Clone(); $n.RotateFlip([System.Drawing.RotateFlipType]::Rotate270FlipNone); Save $n "${base}_n"; $n.Dispose()
}

$GLASS = C '#1E293B'
$GLASS_HI = C '#7DA3C7'
$HEAD = C '#FEF3C7'
$TAIL = C '#DC2626'
$TIRE = C '#0B0D10'

# ---------------------------------------------------------------- cars (drawn facing EAST = +x)
function DrawCar([string]$name, [int]$w, [int]$h, [string]$bodyHex, [string]$style, [int]$frame) {
  $cv = NewCanvas $w $h; $bmp = $cv[0]; $g = $cv[1]
  $body = C $bodyHex
  if ($style -eq 'wreck') { $body = C '#2A2420' }
  $outline = Shade $body 0.45
  $radius = 4
  if ($style -eq 'armored' -or $style -eq 'swat' -or $style -eq 'ambulance') { $radius = 2.5 }

  # tyres peeking out at the four corners
  Rect $g $TIRE ($w * 0.16) 0 6 2; Rect $g $TIRE ($w * 0.68) 0 6 2
  Rect $g $TIRE ($w * 0.16) ($h - 2) 6 2; Rect $g $TIRE ($w * 0.68) ($h - 2) 6 2

  RRect $g $outline 0.5 0.8 ($w - 1) ($h - 1.6) $radius
  RRect $g $body 1.4 1.6 ($w - 2.8) ($h - 3.2) ($radius - 1)
  # body highlight along the upper flank + darker lower flank (top-down volume)
  Rect $g (Shade $body 1.28) 4 2.2 ($w - 9) 1.2
  Rect $g (Shade $body 0.78) 4 ($h - 3.4) ($w - 9) 1.2

  $wsX = 0.60; $wsW = 0.13; $rwX = 0.15; $rwW = 0.10
  if ($style -eq 'sports') { $wsX = 0.50; $wsW = 0.15; $rwX = 0.20; $rwW = 0.08 }
  if ($style -eq 'pickup') { $wsX = 0.58; $rwX = 0.44; $rwW = 0.05 }
  if ($style -eq 'armored' -or $style -eq 'swat') { $wsX = 0.74; $wsW = 0.09; $rwX = 0.06; $rwW = 0.05 }
  if ($style -eq 'ambulance') { $wsX = 0.72; $wsW = 0.11; $rwX = 0.04; $rwW = 0.03 }

  # roof panel between the windows
  $roofCol = Shade $body 0.9
  if ($style -eq 'police') { $roofCol = C '#F8FAFC' }
  if ($style -eq 'ambulance') { $roofCol = C '#E2E8F0' }
  if ($style -eq 'wreck') { $roofCol = C '#1C1917' }
  RRect $g $roofCol ($w * ($rwX + $rwW)) 3.2 ($w * ($wsX - $rwX - $rwW)) ($h - 6.4) 1.5

  # windscreen + rear window (dark glass with a small reflection)
  $glass = $GLASS; if ($style -eq 'wreck') { $glass = C '#0C0A09' }
  RRect $g $glass ($w * $wsX) 3 ($w * $wsW) ($h - 6) 1.5
  Rect $g $GLASS_HI ($w * $wsX + 1) 4 1 ([Math]::Max(2, $h * 0.25))
  RRect $g $glass ($w * $rwX) 3.4 ([Math]::Max(2, $w * $rwW)) ($h - 6.8) 1.2

  switch ($style) {
    'sports' {
      $st = C '#F8FAFC' 230
      Rect $g $st ($w * 0.73) ($h / 2 - 2.4) ($w * 0.25) 1.6
      Rect $g $st ($w * 0.73) ($h / 2 + 0.8) ($w * 0.25) 1.6
      Rect $g $st 2 ($h / 2 - 2.4) ($w * 0.13) 1.6
      Rect $g $st 2 ($h / 2 + 0.8) ($w * 0.13) 1.6
    }
    'muscle' {
      $st = C '#0B0D10' 220
      Rect $g $st ($w * 0.74) ($h / 2 - 2.6) ($w * 0.24) 1.8
      Rect $g $st ($w * 0.74) ($h / 2 + 0.8) ($w * 0.24) 1.8
      Rect $g (C '#94A3B8') ($w * 0.80) ($h / 2 - 0.6) 4 1.2
    }
    'taxi' {
      RRect $g (C '#111827') ($w * 0.36) ($h / 2 - 3) 5 6 1
      Rect $g (C '#FDE047') ($w * 0.36 + 1) ($h / 2 - 2) 3 4
      for ($i = 0; $i -lt 6; $i++) { if ($i % 2 -eq 0) { Rect $g (C '#111827') (4 + $i * 3) ($h - 4) 3 1.4 } }
    }
    'pickup' {
      RRect $g (Shade $body 0.55) 3 3.2 ($w * 0.38) ($h - 6.4) 1
      for ($i = 1; $i -le 3; $i++) { Line $g (Shade $body 0.4) 0.8 (3 + $i * $w * 0.095) 3.6 (3 + $i * $w * 0.095) ($h - 3.6) }
    }
    'armored' {
      for ($i = 0; $i -lt 4; $i++) { Ell $g (C '#CBD5E1') ($w * 0.2 + $i * 6) 4.2 1.6 1.6; Ell $g (C '#CBD5E1') ($w * 0.2 + $i * 6) ($h - 5.8) 1.6 1.6 }
      Line $g (Shade $body 0.5) 1 2.5 ($h / 2) ($w * 0.12) ($h / 2)
    }
    'police' {
      Rect $g (C '#F8FAFC') ($w * 0.74) 2.2 ($w * 0.22) 1.6
      Rect $g (C '#F8FAFC') ($w * 0.74) ($h - 3.8) ($w * 0.22) 1.6
    }
    'ambulance' {
      Rect $g (C '#DC2626') 2 ($h / 2 - 1.2) ($w * 0.66) 2.4
      $cx = $w * 0.34; $cy = $h / 2
      Rect $g (C '#DC2626') ($cx - 1.4) ($cy - 4.5) 2.8 9
      Rect $g (C '#DC2626') ($cx - 4.5) ($cy - 1.4) 9 2.8
    }
    'wreck' {
      Ell $g (C '#F97316' 220) ($w * 0.62) ($h / 2 - 3) 6 6
      Ell $g (C '#FDE047' 220) ($w * 0.65) ($h / 2 - 1.5) 3 3
      Ell $g (C '#57534E') ($w * 0.3) ($h / 2 - 2) 5 4
    }
  }

  # emergency light bars (two frames swap red/blue or red/white)
  if ($style -eq 'police' -or $style -eq 'swat' -or $style -eq 'ambulance') {
    $a = C '#EF4444'; $b = C '#3B82F6'
    if ($style -eq 'ambulance') { $b = C '#FFFFFF' }
    if ($frame -eq 1) { $t = $a; $a = $b; $b = $t }
    $lx = $w * 0.44; if ($style -eq 'ambulance') { $lx = $w * 0.64 }
    RRect $g (C '#0B0D10') ($lx - 0.5) 2.6 4 ($h - 5.2) 1
    Rect $g $a $lx 3.2 3 ($h / 2 - 3.4)
    Rect $g $b $lx ($h / 2 + 0.2) 3 ($h / 2 - 3.4)
  }

  if ($style -ne 'wreck') {
    Rect $g $HEAD ($w - 2.6) 2.6 1.8 3; Rect $g $HEAD ($w - 2.6) ($h - 5.6) 1.8 3
    Rect $g $TAIL 0.8 2.6 1.6 3; Rect $g $TAIL 0.8 ($h - 5.6) 1.6 3
  }
  $g.Dispose()
  SaveRotations $bmp $name
  $bmp.Dispose()
}

DrawCar 'car_compact_a' 32 18 '#38BDF8' 'compact' 0
DrawCar 'car_compact_b' 32 18 '#F472B6' 'compact' 0
DrawCar 'car_sedan_a' 38 20 '#C4523E' 'sedan' 0
DrawCar 'car_sedan_b' 38 20 '#3F7EA6' 'sedan' 0
DrawCar 'car_sedan_c' 38 20 '#CBD5E1' 'sedan' 0
DrawCar 'car_taxi' 38 20 '#EAB308' 'taxi' 0
DrawCar 'car_muscle_a' 41 21 '#B91C1C' 'muscle' 0
DrawCar 'car_muscle_b' 41 21 '#1D4ED8' 'muscle' 0
DrawCar 'car_super_a' 43 20 '#EC4899' 'sports' 0
DrawCar 'car_super_b' 43 20 '#0EA5E9' 'sports' 0
DrawCar 'car_super_c' 43 20 '#F97316' 'sports' 0
DrawCar 'car_pickup_a' 44 22 '#15803D' 'pickup' 0
DrawCar 'car_pickup_b' 44 22 '#9A3412' 'pickup' 0
DrawCar 'car_armored' 46 24 '#475569' 'armored' 0
DrawCar 'car_police_0' 40 21 '#1E293B' 'police' 0
DrawCar 'car_police_1' 40 21 '#1E293B' 'police' 1
DrawCar 'car_swat_0' 45 23 '#0F172A' 'swat' 0
DrawCar 'car_swat_1' 45 23 '#0F172A' 'swat' 1
DrawCar 'car_ambulance_0' 44 22 '#F8FAFC' 'ambulance' 0
DrawCar 'car_ambulance_1' 44 22 '#F8FAFC' 'ambulance' 1
DrawCar 'car_wreck' 40 21 '#2A2420' 'wreck' 0

# ---------------------------------------------------------------- characters (18x18)
$SKIN = C '#E0AC69'
function DrawPed([string]$name, [string]$shirtHex, [string]$hairHex, [string]$mode) {
  $cv = NewCanvas 18 18; $bmp = $cv[0]; $g = $cv[1]
  $shirt = C $shirtHex; $hair = C $hairHex
  Ell $g (C '#000000' 80) 3 4 13 12
  if ($mode -eq 'player') {
    # facing EAST: shoulders span vertically, pistol arm forward
    Rect $g (C '#1F2937') 10 9.6 7 2
    Ell $g $SKIN 9.4 9.2 2.6 2.6
    Ell $g (Shade $shirt 0.5) 4 2 9 14
    Ell $g $shirt 4.8 2.8 7.4 12.4
    Ell $g $SKIN 5.4 5.6 6.6 6.6
    Ell $g $hair 5.0 5.4 4.6 7.0
  } else {
    # facing SOUTH (symmetric top view)
    Ell $g (Shade $shirt 0.5) 2 5 14 9
    Ell $g $shirt 2.8 5.8 12.4 7.4
    Ell $g $SKIN 2.2 8 3 3; Ell $g $SKIN 12.8 8 3 3
    Ell $g $SKIN 5.7 5.4 6.6 6.6
    Ell $g $hair 5.5 5.0 7.0 4.6
    if ($mode -eq 'cop') { Rect $g (C '#0F172A') 5.6 4.6 6.8 2.4; Rect $g (C '#FACC15') 8.2 4.9 1.6 1.4 }
    if ($mode -eq 'medic') { Rect $g (C '#DC2626') 8.3 7 1.4 4.6; Rect $g (C '#DC2626') 6.7 8.6 4.6 1.4 }
    if ($mode -eq 'boss') { RingE $g (C '#FACC15') 1 2.3 5.3 13.4 8.4 }
  }
  $g.Dispose(); return $bmp
}
$player = DrawPed 'player' '#F59E0B' '#1E293B' 'player'; SaveRotations $player 'ped_player'; $player.Dispose()
$civ = @('#E2E8F0', '#F59E0B', '#10B981', '#EC4899', '#38BDF8', '#FB7185')
for ($i = 0; $i -lt $civ.Length; $i++) { $b = DrawPed "ped_civ_$i" $civ[$i] '#3F2A1D' 'civ'; Save $b "ped_civ_$i"; $b.Dispose() }
$gang = @('#B45309', '#9333EA', '#0F766E', '#BE123C')
for ($i = 0; $i -lt $gang.Length; $i++) { $b = DrawPed "ped_gang_$i" $gang[$i] '#0F172A' 'gang'; Save $b "ped_gang_$i"; $b.Dispose() }
$b = DrawPed 'ped_cop' '#1D4ED8' '#0F172A' 'cop'; Save $b 'ped_cop'; $b.Dispose()
$b = DrawPed 'ped_medic' '#F8FAFC' '#0F172A' 'medic'; Save $b 'ped_medic'; $b.Dispose()
$b = DrawPed 'ped_enemy' '#DC2626' '#1E293B' 'enemy'; Save $b 'ped_enemy'; $b.Dispose()
$b = DrawPed 'ped_boss' '#7C3AED' '#FACC15' 'boss'; Save $b 'ped_boss'; $b.Dispose()

# downed variants (fatal = blood pool, knocked out = dizzy stars)
$cv = NewCanvas 18 18; $g = $cv[1]
Ell $g (C '#991B1B' 190) 1 3 16 12
Rect $g (C '#64748B') 4 7 9 4; Ell $g $SKIN 11.5 6.5 5 5
$g.Dispose(); Save $cv[0] 'ped_down'; $cv[0].Dispose()
$cv = NewCanvas 18 18; $g = $cv[1]
Ell $g (C '#000000' 70) 2 5 14 9
Rect $g (C '#94A3B8') 4 7 9 4; Ell $g $SKIN 11.5 6.5 5 5
Ell $g (C '#FACC15') 2 2 3 3; Ell $g (C '#FACC15') 13 1 3 3; Ell $g (C '#FACC15') 8 13 3 3
$g.Dispose(); Save $cv[0] 'ped_ko'; $cv[0].Dispose()

# ---------------------------------------------------------------- props
$cv = NewCanvas 30 30; $g = $cv[1]
Ell $g (C '#000000' 70) 8 9 20 18
$frond = C '#2F9E44'; $frondD = C '#1F6F30'
for ($i = 0; $i -lt 7; $i++) {
  $g.ResetTransform(); $g.TranslateTransform(15, 15); $g.RotateTransform([single]($i * 51.4 + 10))
  Ell $g $frondD 1 -3 13 6
  Ell $g $frond 2 -2.3 11 4.4
  Line $g $frondD 0.8 2 0 12 0
}
$g.ResetTransform()
Ell $g (C '#7C4A1E') 12 12 6 6; Ell $g (C '#A16207') 13 13 2.4 2.4
$g.Dispose(); Save $cv[0] 'prop_palm'; $cv[0].Dispose()

$cv = NewCanvas 26 26; $g = $cv[1]
Ell $g (C '#000000' 70) 5 6 20 19
Ell $g (C '#1F6B35') 2 2 22 22
Ell $g (C '#2E8B47') 4 3 13 13; Ell $g (C '#2E8B47') 11 9 12 12
Ell $g (C '#4FB36A') 6 5 6 5; Ell $g (C '#4FB36A') 14 11 5 4
$g.Dispose(); Save $cv[0] 'prop_tree'; $cv[0].Dispose()

# ---------------------------------------------------------------- roof details
$cv = NewCanvas 22 22; $g = $cv[1]
RRect $g (C '#475569') 0.5 0.5 21 21 3; RRect $g (C '#94A3B8') 1.5 1.5 19 19 2.5
Ell $g (C '#334155') 4 4 14 14
Line $g (C '#CBD5E1') 1.4 6 11 16 11; Line $g (C '#CBD5E1') 1.4 11 6 11 16
Ell $g (C '#E2E8F0') 9.5 9.5 3 3
$g.Dispose(); Save $cv[0] 'roof_ac'; $cv[0].Dispose()

$cv = NewCanvas 40 18; $g = $cv[1]
for ($k = 0; $k -lt 2; $k++) {
  $ox = $k * 21
  RRect $g (C '#475569') ($ox + 0.5) 0.5 18 17 2; RRect $g (C '#A3AFC0') ($ox + 1.5) 1.5 16 15 2
  for ($i = 0; $i -lt 4; $i++) { Line $g (C '#64748B') 1 ($ox + 3) (4 + $i * 3) ($ox + 16) (4 + $i * 3) }
}
$g.Dispose(); Save $cv[0] 'roof_vents'; $cv[0].Dispose()

function Neon([string]$name, [string]$hex) {
  $cv = NewCanvas 52 14; $g = $cv[1]
  RRect $g (C '#160B1C') 0.5 0.5 51 13 3
  RRectStroke $g (C $hex 90) 3 2.5 2.5 47 9 3
  RRectStroke $g (C $hex) 1.2 2.5 2.5 47 9 3
  $c = C $hex
  for ($i = 0; $i -lt 6; $i++) { Rect $g $c (7 + $i * 6.6) 5 4 1.2; Rect $g $c (7 + $i * 6.6) 7.8 4 1.2; if ($i % 2 -eq 0) { Rect $g $c (7 + $i * 6.6) 5 1.2 4 } }
  $g.Dispose(); Save $cv[0] $name; $cv[0].Dispose()
}
Neon 'roof_neon_pink' '#FF3EA5'
Neon 'roof_neon_cyan' '#22D3EE'

$cv = NewCanvas 44 44; $g = $cv[1]
Ell $g (C '#1F2937') 0.5 0.5 43 43
RingE $g (C '#FACC15') 2.4 3.5 3.5 37 37
$wh = C '#F8FAFC'
Rect $g $wh 14 12 3.2 20; Rect $g $wh 26.8 12 3.2 20; Rect $g $wh 14 20.4 16 3.2
$g.Dispose(); Save $cv[0] 'roof_helipad'; $cv[0].Dispose()

$cv = NewCanvas 30 30; $g = $cv[1]
RRect $g (C '#CBD5E1') 0.5 0.5 29 29 4; RRect $g (C '#F8FAFC') 2 2 26 26 3
Rect $g (C '#DC2626') 12 5 6 20; Rect $g (C '#DC2626') 5 12 20 6
$g.Dispose(); Save $cv[0] 'roof_hospital'; $cv[0].Dispose()

$cv = NewCanvas 30 30; $g = $cv[1]
Ell $g (C '#1E3A8A') 0.5 0.5 29 29; Ell $g (C '#2563EB') 2.5 2.5 25 25
$pts = @()
for ($i = 0; $i -lt 10; $i++) { $r = 10.5; if ($i % 2 -eq 1) { $r = 4.4 }; $a = -[Math]::PI / 2 + $i * [Math]::PI / 5; $pts += (15 + [Math]::Cos($a) * $r); $pts += (15 + [Math]::Sin($a) * $r) }
Poly $g (C '#F8FAFC') $pts
$g.Dispose(); Save $cv[0] 'roof_police'; $cv[0].Dispose()

$cv = NewCanvas 40 24; $g = $cv[1]
RRect $g (C '#94A3B8') 0.5 0.5 39 23 2; Rect $g (C '#1E3A8A') 2 2 36 20
for ($i = 1; $i -lt 6; $i++) { Line $g (C '#60A5FA') 0.8 (2 + $i * 6) 2 (2 + $i * 6) 22 }
Line $g (C '#60A5FA') 0.8 2 12 38 12
$g.Dispose(); Save $cv[0] 'roof_solar'; $cv[0].Dispose()

$cv = NewCanvas 28 28; $g = $cv[1]
RRect $g (C '#475569') 0.5 0.5 27 27 2; Rect $g (C '#7DD3FC' 230) 2.5 2.5 23 23
Line $g (C '#475569') 1.4 14 2 14 26; Line $g (C '#475569') 1.4 2 14 26 14
Rect $g (C '#E0F2FE') 4 4 6 2
$g.Dispose(); Save $cv[0] 'roof_skylight'; $cv[0].Dispose()

$cv = NewCanvas 44 26; $g = $cv[1]
$cc = @('#B91C1C', '#1D4ED8', '#CA8A04')
for ($k = 0; $k -lt 3; $k++) {
  $col = C $cc[$k]; $oy = $k * 8.6
  Rect $g (Shade $col 0.6) 0.5 ($oy + 0.5) 43 8; Rect $g $col 1.5 ($oy + 1.3) 41 6.4
  for ($i = 1; $i -lt 10; $i++) { Line $g (Shade $col 0.7) 0.8 ($i * 4.4) ($oy + 1.3) ($i * 4.4) ($oy + 7.7) }
}
$g.Dispose(); Save $cv[0] 'roof_containers'; $cv[0].Dispose()

$cv = NewCanvas 12 12; $g = $cv[1]
Rect $g (C '#7F1D1D') 0.5 0.5 11 11; Rect $g (C '#B45309') 1.5 1.5 9 9; Rect $g (C '#1C1917') 3.5 3.5 5 5
$g.Dispose(); Save $cv[0] 'roof_chimney'; $cv[0].Dispose()

# ---------------------------------------------------------------- lane markings (native 4x800 / 800x4 dashes)
$dash = C '#E5B93A'
$cv = NewCanvas 4 800; $g = $cv[1]; $g.SmoothingMode = 'None'
for ($y = 10; $y -lt 800; $y += 48) { Rect $g $dash 0 $y 4 28 }
$g.Dispose(); Save $cv[0] 'lane_v'; $cv[0].Dispose()
$cv = NewCanvas 800 4; $g = $cv[1]; $g.SmoothingMode = 'None'
for ($x = 10; $x -lt 800; $x += 48) { Rect $g $dash $x 0 28 4 }
$g.Dispose(); Save $cv[0] 'lane_h'; $cv[0].Dispose()

# ---------------------------------------------------------------- pickups
$cv = NewCanvas 16 10; $g = $cv[1]
RRect $g (C '#14532D') 0.5 0.5 15 9 1.5; RRect $g (C '#22C55E') 1.4 1.4 13.2 7.2 1
Ell $g (C '#BBF7D0') 5.5 2.5 5 5; Rect $g (C '#14532D') 7.5 3 1 4
$g.Dispose(); Save $cv[0] 'pk_cash'; $cv[0].Dispose()

$cv = NewCanvas 18 18; $g = $cv[1]
Ell $g (C '#0F172A') 0.5 0.5 17 17; RingE $g (C '#38BDF8') 1.6 1.5 1.5 15 15
Rect $g (C '#E2E8F0') 4.5 7 9 2.6; Rect $g (C '#E2E8F0') 5 8.5 2.6 4.5; Rect $g (C '#FACC15') 12 7.2 1.6 1.6
$g.Dispose(); Save $cv[0] 'pk_weapon'; $cv[0].Dispose()

$cv = NewCanvas 18 18; $g = $cv[1]
Rect $g (C '#78350F') 0.5 0.5 17 17; Rect $g (C '#D97706') 2 2 14 14
Line $g (C '#78350F') 1.6 2.5 2.5 15.5 15.5; Line $g (C '#78350F') 1.6 15.5 2.5 2.5 15.5
Rect $g (C '#FEF3C7') 2 2 14 1
$g.Dispose(); Save $cv[0] 'pk_crate'; $cv[0].Dispose()

$cv = NewCanvas 16 16; $g = $cv[1]
RRect $g (C '#94A3B8') 0.5 0.5 15 15 2.5; RRect $g (C '#F8FAFC') 1.5 1.5 13 13 2
Rect $g (C '#DC2626') 6.4 3.5 3.2 9; Rect $g (C '#DC2626') 3.5 6.4 9 3.2
$g.Dispose(); Save $cv[0] 'pk_medkit'; $cv[0].Dispose()

$files = Get-ChildItem $Out -Filter *.png
"{0} sprites, {1} bytes total" -f $files.Count, ($files | Measure-Object Length -Sum).Sum
