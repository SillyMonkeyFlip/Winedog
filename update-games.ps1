# WineDog - rebuild the games list (Games\games.json)
# Run by double-clicking "Update Games.bat" after adding or removing games.
#
# A game is any folder in Games that has an index.html. If a folder has no index.html,
# each folder inside it that does is a game (like "Baldis Basics\1.4.5").
# A folder with a file named folder.txt in it is a game folder: it shows as one tile on the
# Games page, named after the folder, with a picture inside it as its cover, and opens to
# the games inside it.
# Names and icons you've edited in games.json are kept.
# A game with a file named special.txt in its folder only shows for accounts with "Special games" switched on in /dev.
# A game with a file named vr.txt in its folder is a VR (WebXR) game: it gets a VR badge and shows in the VR tab on headsets.

# -NoPause is used by the WineDog Panel app, which shows the output itself.
param([switch]$NoPause)

$ErrorActionPreference = 'Continue'
$root  = Split-Path -Parent $MyInvocation.MyCommand.Path
$games = Join-Path $root 'Games'
$out   = Join-Path $games 'games.json'

if (-not (Test-Path $games)) { Write-Host "No Games folder found at $games" -ForegroundColor Red; if (-not $NoPause) { Read-Host "Press Enter to close" }; exit 1 }

# Keep anything already in games.json (custom names and icons).
# Pictures this script picked itself are marked "iconAuto" and get picked again each run,
# so dropping a new picture into a game's folder is enough. A picture you set by hand
# in games.json (remove "iconAuto" or set it to false) is always kept.
$existing = @{}
$existingFolders = @{}
$firstAutoRun = $false
if (Test-Path $out) {
  try {
    $old = Get-Content $out -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($g in $old.games) { $existing[$g.path] = $g }
    foreach ($f in @($old.folders)) { if ($f) { $existingFolders[$f.path] = $f } }
    # Older lists had no "iconAuto" marks; every picture in them was picked by this script.
    $firstAutoRun = -not ($old.games | Where-Object { $_.PSObject.Properties.Name -contains 'iconAuto' })
  } catch { Write-Host "  Couldn't read the old games.json, starting fresh." -ForegroundColor Yellow }
}

$imageExt = '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico', '.avif'
$keywords = 'cover', 'icon', 'thumb', 'logo', 'splash', 'banner', 'poster', 'title', 'teaser', 'preview', 'card', 'capsule', 'header', 'screenshot'
# Pictures that are part of a game engine's loading screen, never the game's own picture.
$junk = 'gears|progress|loading|loader|spinner|y8-logo|unity-logo|sprite|atlas|tileset|tilesheet|font|button|btn|arrow|cursor|fullscreen|webgl-logo'

# Picks the best picture for a game. Lower score wins:
#   1. A picture you dropped straight into the game's folder (any name) beats anything deeper.
#   2. Within that, a file named like the game, then names like cover/icon/thumb/logo,
#      then favicons, then any other picture (largest first).
#   3. Pictures inside engine folders (TemplateData, Build) only win if nothing else exists.
function Find-Icon($dir) {
  $gname = ((Split-Path $dir -Leaf).ToLower() -replace '[^a-z0-9]', '')
  $best = $null; $bestScore = [double]::MaxValue; $bestSize = -1
  $files = Get-ChildItem -LiteralPath $dir -Recurse -File -Depth 2 -ErrorAction SilentlyContinue |
    Where-Object { $imageExt -contains $_.Extension.ToLower() }
  foreach ($f in $files) {
    $name = $f.Name.ToLower()
    $base = ([IO.Path]::GetFileNameWithoutExtension($name) -replace '[^a-z0-9]', '')
    $rel = $f.FullName.Substring($dir.Length + 1)
    $depth = ($rel.Split('\').Count - 1)
    if ($name -match $junk) { continue }
    if ($f.Length -lt 800) { continue }   # tiny files are dots and arrows, not covers

    if ($gname -and $base -eq $gname) { $tier = 1 }
    else {
      $tier = 5
      for ($i = 0; $i -lt $keywords.Count; $i++) { if ($name.Contains($keywords[$i])) { $tier = 2 + $i * 0.01; break } }
      if ($tier -eq 5 -and $name.StartsWith('favicon')) { $tier = 4 }
    }
    $score = $tier * 10
    # Favicons are tiny tab icons, so even in the top folder they rank like a deeper picture.
    $isFav = $name.StartsWith('favicon') -or $name.EndsWith('.ico')
    if ($depth -gt 0 -or $isFav) { $score += 50 + $depth }
    if ($rel.ToLower() -match '(^|\\)(templatedata\d*|build|lib|libs|node_modules|vendor)\\') { $score += 30 }
    if ($name.EndsWith('.ico') -or $name.EndsWith('.gif')) { $score += 1 }

    if ($score -lt $bestScore -or ($score -eq $bestScore -and $f.Length -gt $bestSize)) {
      $bestScore = $score; $bestSize = $f.Length; $best = $rel
    }
  }
  if ($best) { return ($best -replace '\\', '/') }
  return $null
}

function Pretty($folder) {
  $n = $folder -replace '[-_]', ' '
  if ($n -ceq $n.ToLower()) { $n = (Get-Culture).TextInfo.ToTitleCase($n) }
  return $n
}

$list = New-Object System.Collections.ArrayList
$folders = New-Object System.Collections.ArrayList
$found = 0; $added = 0
$moved = @{}

# Picks the cover for a game folder: a picture sitting straight inside the folder
# (not inside one of its games). Names like cover/icon/thumb win, then the biggest picture.
function Find-FolderIcon($dir) {
  $best = $null; $bestScore = [double]::MaxValue; $bestSize = -1
  $files = Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue |
    Where-Object { $imageExt -contains $_.Extension.ToLower() }
  foreach ($f in $files) {
    $name = $f.Name.ToLower()
    $score = 5
    for ($i = 0; $i -lt $keywords.Count; $i++) { if ($name.Contains($keywords[$i])) { $score = 2 + $i * 0.01; break } }
    if ($name.EndsWith('.ico')) { $score += 3 }
    if ($score -lt $bestScore -or ($score -eq $bestScore -and $f.Length -gt $bestSize)) {
      $bestScore = $score; $bestSize = $f.Length; $best = $f.Name
    }
  }
  return $best
}

function Get-Rel($d) { return ($d.FullName.Substring($games.Length + 1) -replace '\\', '/') }

# A game that was moved (for example into a game folder) keeps its name and picture settings.
# It's found by its folder name, among the old entries whose folder is gone.
function Find-Moved($d, $table) {
  foreach ($p in @($table.Keys)) {
    if ($moved.ContainsKey($p)) { continue }
    if (($p -split '/')[-1] -ne $d.Name) { continue }
    if (Test-Path -LiteralPath (Join-Path $games ($p -replace '/', '\'))) { continue }
    return $p
  }
  return $null
}

function Add-Game($d, $name, $folderRel) {
  $rel = Get-Rel $d
  $script:found++
  $g = $null
  if ($existing.ContainsKey($rel)) { $g = $existing[$rel] }
  else {
    $old = Find-Moved $d $existing
    if ($old) { $g = $existing[$old]; $moved[$old] = $true; Write-Host "  > $($g.name) moved: $old -> $rel" -ForegroundColor Cyan }
  }
  if ($g) {
    $icon = $g.icon
    $auto = $firstAutoRun -or ($g.PSObject.Properties.Name -contains 'iconAuto' -and $g.iconAuto)
    $missing = -not $icon -or -not (Test-Path -LiteralPath (Join-Path $d.FullName ($icon -replace '/', '\')))
    if ($auto -or $missing) {
      $newIcon = Find-Icon $d.FullName
      if ($newIcon -ne $icon) { Write-Host "  * $($g.name): picture $(if ($icon) { $icon } else { '(none)' }) -> $(if ($newIcon) { $newIcon } else { '(none)' })" -ForegroundColor DarkCyan }
      $icon = $newIcon; $auto = $true
    }
    $entry = [ordered]@{ name = $g.name; path = $rel; icon = $icon; iconAuto = $auto }
  } else {
    $entry = [ordered]@{ name = $name; path = $rel; icon = (Find-Icon $d.FullName); iconAuto = $true }
    Write-Host "  + $name$(if ($folderRel) { "  (in $folderRel)" })" -ForegroundColor Green
    $script:added++
  }
  # A game with a file named special.txt in its folder is only shown to Special and Admin accounts.
  if (Test-Path -LiteralPath (Join-Path $d.FullName 'special.txt')) { $entry.special = $true }
  # A game with a file named vr.txt in its folder is a VR (WebXR) game. On a VR headset it shows in the
  # VR tab and opens on its own page, so it can start VR. A "vr": true set by hand in games.json is kept too.
  if ((Test-Path -LiteralPath (Join-Path $d.FullName 'vr.txt')) -or ($g -and $g.PSObject.Properties.Name -contains 'vr' -and $g.vr)) { $entry.vr = $true }
  # A game with a file named fill.txt in its folder fills the whole player: the default Unity WebGL
  # page's box, logo and footer are hidden (see assets/game-hook.js). Ticked in WineDog Panel.
  if (Test-Path -LiteralPath (Join-Path $d.FullName 'fill.txt')) { $entry.fill = $true }
  if ($folderRel) { $entry.folder = $folderRel }
  # A place in the list set by dragging in WineDog Panel is kept.
  if ($g -and $null -ne $g.order) { $entry.order = $g.order }
  [void]$list.Add($entry)
}

# A game folder is any folder with a file named folder.txt in it. Its name is the
# folder's name, a picture straight inside it is its cover, and the games inside it
# show up when you open it on the Games page. Folders can hold other folders too.
function Add-Folder($d, $parentRel) {
  $rel = Get-Rel $d
  $f = $null
  if ($existingFolders.ContainsKey($rel)) { $f = $existingFolders[$rel] }
  $icon = $null; $auto = $true
  if ($f -and $f.icon -and -not ($f.PSObject.Properties.Name -contains 'iconAuto' -and $f.iconAuto) -and
      (Test-Path -LiteralPath (Join-Path $d.FullName ($f.icon -replace '/', '\')))) {
    $icon = $f.icon; $auto = $false   # a cover you set by hand
  } else { $icon = Find-FolderIcon $d.FullName }
  $name = if ($f) { $f.name } else { $d.Name }
  if (-not $f) { Write-Host "  + Folder: $name" -ForegroundColor Magenta }
  $entry = [ordered]@{ name = $name; path = $rel; icon = $icon; iconAuto = $auto }
  if ($parentRel) { $entry.folder = $parentRel }
  # An emoji, a color and a place in the list set in WineDog Panel are kept.
  if ($f) { foreach ($k in 'emoji', 'color', 'order') { if ($null -ne $f.$k -and "$($f.$k)" -ne '') { $entry[$k] = $f.$k } } }
  [void]$folders.Add($entry)
}

# Looks through one folder. Inside it:
#   - a folder with folder.txt is a game folder (looked through the same way),
#   - a folder with index.html is a game,
#   - any other folder holds versions of a game, each with its own index.html (like "Baldis Basics\1.4.5").
function Scan($dir, $folderRel) {
  foreach ($top in Get-ChildItem -LiteralPath $dir -Directory | Sort-Object Name) {
    if (Test-Path -LiteralPath (Join-Path $top.FullName 'folder.txt')) {
      Add-Folder $top $folderRel
      Scan $top.FullName (Get-Rel $top)
    } elseif (Test-Path -LiteralPath (Join-Path $top.FullName 'index.html')) {
      Add-Game $top (Pretty $top.Name) $folderRel
    } else {
      foreach ($d in Get-ChildItem -LiteralPath $top.FullName -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'index.html') } | Sort-Object Name) {
        Add-Game $d "$(Pretty $top.Name): $(Pretty $d.Name)" $folderRel
      }
    }
  }
}

Scan $games $null

$json = [ordered]@{
  folders = @($folders | Sort-Object { $_.name })
  games   = @($list | Sort-Object { $_.name })
} | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText($out, $json, (New-Object System.Text.UTF8Encoding $false))

$gone = @($existing.Keys | Where-Object { $p = $_; -not $moved.ContainsKey($p) -and -not ($list | Where-Object { $_.path -eq $p }) })
foreach ($p in $gone) { Write-Host "  - $($existing[$p].name) (folder no longer there)" -ForegroundColor Yellow }

Write-Host ""
Write-Host "  $found games listed ($added new, $($gone.Count) removed), $($folders.Count) game folders." -ForegroundColor Cyan
Write-Host "  Pictures: drop an image straight into a game's folder and run this again; it's picked first."
Write-Host "  Game folders: put a file named folder.txt and a cover picture in a folder, then move games into it."
Write-Host "  To rename a game or force a picture, edit Games\games.json (set iconAuto to false to keep your picture)."
Write-Host "  VR games: put an empty file named vr.txt in a WebXR game's folder."

Write-Host "  Commit and push in GitHub Desktop to put the changes online."
Write-Host ""
if (-not $NoPause) { Read-Host "Press Enter to close" }
