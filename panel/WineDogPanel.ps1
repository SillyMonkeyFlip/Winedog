# WineDog Panel - a Windows app for managing WineDog's games, game categories and tab presets.
# Start it with "WineDog Panel.bat" in the main Winedog folder (or the WineDog Panel shortcut it makes).
#
# How it works: this script runs a small web server on this computer only (localhost) and opens
# the panel (panel\app) in its own Edge window. The server does the local work (games.json,
# game folders, Tab Presets, git) and passes category and people changes on to the WineDog Worker.
# It stops by itself a little while after the panel window is closed.
#
# Keep this file plain ASCII: Windows PowerShell 5.1 reads files without a BOM as ANSI.
#
# WineDog Panel.exe (panel/launcher) runs a copy of this file with -Launcher set to the exe. The Winedog
# folder is then found by itself (or asked for once) instead of being the folder above this one.

param([string]$Root, [string]$Launcher)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName Microsoft.VisualBasic
[System.Windows.Forms.Application]::EnableVisualStyles()
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$here       = Split-Path -Parent $MyInvocation.MyCommand.Path
$appDir     = Join-Path $here 'app'
$utf8       = New-Object System.Text.UTF8Encoding $false

# ------------------------------------------------------------------ shortcuts
# Made once, so the panel opens from the Start menu and the desktop like any other app.
function Add-Shortcuts {
  $bat = if ($Launcher -and (Test-Path -LiteralPath $Launcher)) { $Launcher } else { Join-Path $root 'WineDog Panel.bat' }
  $icon = Join-Path $root 'favicon.ico'
  $places = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs'))
  $shell = New-Object -ComObject WScript.Shell
  foreach ($dir in $places) {
    $lnk = Join-Path $dir 'WineDog Panel.lnk'
    if (Test-Path -LiteralPath $lnk) { continue }
    try {
      $s = $shell.CreateShortcut($lnk)
      $s.TargetPath = $bat
      $s.WorkingDirectory = $root
      $s.WindowStyle = 7
      if (Test-Path -LiteralPath $icon) { $s.IconLocation = $icon }
      $s.Description = 'Manage WineDog games, categories and tabs'
      $s.Save()
    } catch { }
  }
}

# ------------------------------------------------------------------ helpers

function Fail($status, $msg) { throw (New-Object System.Exception ("HTTP$status|" + $msg)) }

# A path inside Games or Tab Presets, from a path the panel sent ("Baldis Basics + Mods/-b").
function Inside($base, $rel) {
  $rel = [string]$rel
  if ($rel -match '(^|[\\/])\.\.([\\/]|$)' -or $rel -match ':') { Fail 400 'Bad path.' }
  $full = [IO.Path]::GetFullPath((Join-Path $base ($rel -replace '/', '\')))
  $b = [IO.Path]::GetFullPath($base).TrimEnd('\')
  if ($full -ne $b -and -not $full.StartsWith($b + '\', [StringComparison]::OrdinalIgnoreCase)) { Fail 400 'Bad path.' }
  return $full
}

function Clean-Name($name) {
  $n = ([string]$name).Trim()
  if (-not $n -or $n -eq '.' -or $n -eq '..' -or $n -match '[\\/:*?"<>|]') { Fail 400 'Names can''t be empty or use \ / : * ? " < > |' }
  if ($n.Length -gt 80) { Fail 400 'That name is too long.' }
  return $n
}

function To-Recycle($path) {
  if (Test-Path -LiteralPath $path -PathType Container) {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($path, 'OnlyErrorDialogs', 'SendToRecycleBin')
  } elseif (Test-Path -LiteralPath $path) {
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($path, 'OnlyErrorDialogs', 'SendToRecycleBin')
  }
}

# Windows file and folder pickers, shown on top of the panel window.
function With-Owner([scriptblock]$show) {
  $owner = New-Object System.Windows.Forms.Form
  $owner.TopMost = $true; $owner.ShowInTaskbar = $false; $owner.Opacity = 0
  $owner.StartPosition = 'CenterScreen'; $owner.Size = New-Object System.Drawing.Size 1, 1
  $owner.Show(); $owner.Activate()
  try { return (& $show $owner) } finally { $owner.Close(); $owner.Dispose() }
}
function Pick-Folder($title) {
  With-Owner {
    param($o)
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = $title; $d.ShowNewFolderButton = $false
    if ($d.ShowDialog($o) -eq 'OK') { return $d.SelectedPath } else { return $null }
  }
}
$imageFilter = 'Pictures|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.svg;*.ico;*.avif'
function Pick-Image($title) {
  With-Owner {
    param($o)
    $d = New-Object System.Windows.Forms.OpenFileDialog
    $d.Title = $title; $d.Filter = $imageFilter; $d.Multiselect = $false
    if ($d.ShowDialog($o) -eq 'OK') { return $d.FileName } else { return $null }
  }
}

# ------------------------------------------------------------------ the Winedog folder
# The folder above this one when started from "WineDog Panel.bat". From the exe: the last folder used,
# then the usual places, and otherwise it asks once.
function Is-Winedog($p) { return $p -and (Test-Path -LiteralPath (Join-Path $p 'Games\games.json')) -and (Test-Path -LiteralPath (Join-Path $p 'assets\config.js')) }
$saved = Join-Path $env:LOCALAPPDATA 'WineDogPanel\folder.txt'
if (-not (Is-Winedog $Root)) {
  $Root = $null
  $tries = @((Split-Path -Parent $here))
  if (Test-Path -LiteralPath $saved) { $tries += ([IO.File]::ReadAllText($saved)).Trim() }
  $tries += @((Join-Path $env:USERPROFILE 'Videos\Winedog'), (Join-Path $env:USERPROFILE 'Documents\GitHub\Winedog'),
    (Join-Path $env:USERPROFILE 'Documents\Winedog'), (Join-Path $env:USERPROFILE 'Desktop\Winedog'))
  foreach ($t in $tries) { if (Is-Winedog $t) { $Root = $t; break } }
}
while (-not $Root) {
  $p = Pick-Folder 'Where is your Winedog folder? (the one with Games, Tab Presets and assets in it)'
  if (-not $p) { exit 0 }
  if (Is-Winedog $p) { $Root = $p }
  else { [System.Windows.Forms.MessageBox]::Show("That isn't the Winedog folder. Pick the folder that has Games\games.json in it.", 'WineDog Panel') | Out-Null }
}
$root = [IO.Path]::GetFullPath($Root)
try { New-Item -ItemType Directory -Force -Path (Split-Path -Parent $saved) | Out-Null; [IO.File]::WriteAllText($saved, $root) } catch { }
$gamesDir   = Join-Path $root 'Games'
$presetsDir = Join-Path $root 'Tab Presets'

# The Worker address, from assets\config.js (the same one the site uses).
$api = ''
try {
  $cfg = [IO.File]::ReadAllText((Join-Path $root 'assets\config.js'))
  $api = [regex]::Match($cfg, "WINEDOG_API\s*=\s*'([^']+)'").Groups[1].Value.TrimEnd('/')
} catch { }

$imageExt = '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico', '.avif'

try { Add-Shortcuts } catch { }

# Runs one of the existing update scripts and returns what it printed.
function Run-Script($name) {
  $ps1 = Join-Path $root $name
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  # -NonInteractive: a copy of the script without -NoPause stops at its last "Press Enter" instead of waiting.
  try { $out = $null | & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $ps1 -NoPause 2>&1 | Out-String }
  finally { $ErrorActionPreference = $old }
  return $out.Trim()
}
function Update-Games { Run-Script 'update-games.ps1' }
function Update-Tabs { Run-Script 'update-tab-presets.ps1' }

$gamesJson = Join-Path $gamesDir 'games.json'
function Read-Games { return ([IO.File]::ReadAllText($gamesJson, $utf8) | ConvertFrom-Json) }
function Write-Games($data) {
  $json = [ordered]@{ folders = @($data.folders | Where-Object { $_ }); games = @($data.games | Where-Object { $_ }) } | ConvertTo-Json -Depth 5
  [IO.File]::WriteAllText($gamesJson, $json, $utf8)
}
function Set-Prop($obj, $name, $value) {
  if ($obj.PSObject.Properties.Name -contains $name) { $obj.$name = $value }
  else { $obj | Add-Member -NotePropertyName $name -NotePropertyValue $value }
}

# Copies a picture into a folder as cover.<ext> (or cover-2.<ext> and so on) and returns its file name.
function Copy-Cover($src, $dir) {
  $ext = [IO.Path]::GetExtension($src).ToLower()
  $name = "cover$ext"; $i = 2
  while (Test-Path -LiteralPath (Join-Path $dir $name)) {
    if ([IO.Path]::GetFullPath((Join-Path $dir $name)) -eq [IO.Path]::GetFullPath($src)) { return $name }
    $name = "cover-$i$ext"; $i++
  }
  Copy-Item -LiteralPath $src -Destination (Join-Path $dir $name)
  return $name
}

# git: the one on PATH, or the copy that comes with GitHub Desktop.
function Find-Git {
  $g = Get-Command git -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($g) { return $g.Source }
  if (-not $env:LOCALAPPDATA) { return $null }
  $gd = Join-Path $env:LOCALAPPDATA 'GitHubDesktop'
  if (Test-Path -LiteralPath $gd) {
    $c = Get-ChildItem -LiteralPath $gd -Directory -Filter 'app-*' | Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName 'resources\app\git\cmd\git.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if ($c) { return $c }
  }
  return $null
}
function Git([string[]]$a) {
  $git = Find-Git
  if (-not $git) { Fail 500 'git was not found.' }
  $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    $out = & $git -C $root @a 2>&1 | Out-String
    return @{ code = $LASTEXITCODE; out = $out.TrimEnd() }
  } finally { $ErrorActionPreference = $old }
}
$publishPaths = @('Games', 'Tab Presets')

# ------------------------------------------------------------------ local routes

function Local-Route($m, $path, $q, $body) {
  switch -Regex ("$m $path") {
    '^GET /local/info$' {
      return @{ root = $root; api = $api; git = [bool](Find-Git) }
    }
    '^GET /local/ping$' { return @{ ok = $true } }

    # ---------------- games
    '^GET /local/games$' { return (Read-Games) }
    '^GET /local/images$' {
      $dir = Inside $gamesDir $q['dir']
      $list = @(Get-ChildItem -LiteralPath $dir -Recurse -File -Depth 2 -ErrorAction SilentlyContinue |
        Where-Object { $imageExt -contains $_.Extension.ToLower() -and $_.Length -ge 800 } |
        Sort-Object { $_.FullName.Split('\').Count }, @{ Expression = { $_.Length }; Descending = $true } |
        Select-Object -First 60 |
        ForEach-Object { $_.FullName.Substring($dir.Length + 1) -replace '\\', '/' })
      return @{ images = $list }
    }
    '^POST /local/game$' {
      # Change one game or game folder: name, picture, Special, VR.
      $data = Read-Games
      $isFolder = [bool]$body.folder
      $list = if ($isFolder) { $data.folders } else { $data.games }
      $g = $list | Where-Object { $_.path -eq $body.path } | Select-Object -First 1
      if (-not $g) { Fail 404 'That game is not in games.json. Click Rescan.' }
      if ($null -ne $body.name) {
        $n = ([string]$body.name).Trim()
        if (-not $n) { Fail 400 'Give it a name.' }
        $g.name = $n
      }
      if ($null -ne $body.icon) {
        $dir = Inside $gamesDir $g.path
        if ($body.icon -and -not (Test-Path -LiteralPath (Inside $dir $body.icon))) { Fail 400 'That picture is not in the folder.' }
        Set-Prop $g 'icon' ([string]$body.icon); Set-Prop $g 'iconAuto' $false
      }
      if (-not $isFolder -and $null -ne $body.special) {
        $flag = Join-Path (Inside $gamesDir $g.path) 'special.txt'
        if ($body.special) {
          if (-not (Test-Path -LiteralPath $flag)) { [IO.File]::WriteAllText($flag, "Only accounts with Special games switched on in /dev see this game.`r`n", $utf8) }
          Set-Prop $g 'special' $true
        } else {
          if (Test-Path -LiteralPath $flag) { Remove-Item -LiteralPath $flag -Force }
          $g.PSObject.Properties.Remove('special')
        }
      }
      if (-not $isFolder -and $null -ne $body.vr) {
        $flag = Join-Path (Inside $gamesDir $g.path) 'vr.txt'
        if ($body.vr) {
          if (-not (Test-Path -LiteralPath $flag)) { [IO.File]::WriteAllText($flag, "This is a VR (WebXR) game. On a VR headset it shows in the VR tab.`r`n", $utf8) }
          Set-Prop $g 'vr' $true
        } else {
          if (Test-Path -LiteralPath $flag) { Remove-Item -LiteralPath $flag -Force }
          $g.PSObject.Properties.Remove('vr')
        }
      }
      Write-Games $data
      return @{ ok = $true }
    }
    '^POST /local/game/picture$' {
      # Pick a picture from the computer and copy it into the game's folder as its cover.
      $dir = Inside $gamesDir $body.path
      $src = Pick-Image 'Pick a cover picture'
      if (-not $src) { return @{ cancelled = $true } }
      $name = Copy-Cover $src $dir
      $data = Read-Games
      $list = if ($body.folder) { $data.folders } else { $data.games }
      $g = $list | Where-Object { $_.path -eq $body.path } | Select-Object -First 1
      if ($g) { Set-Prop $g 'icon' $name; Set-Prop $g 'iconAuto' $false; Write-Games $data }
      return @{ ok = $true; icon = $name }
    }
    '^POST /local/games/scan$' { return @{ ok = $true; output = (Update-Games) } }
    '^POST /local/games/add$' {
      # Copy a game's folder (with its index.html) into Games, or into a game folder.
      $into = if ($body.into) { Inside $gamesDir $body.into } else { $gamesDir }
      $src = Pick-Folder 'Pick the game''s folder (the one with index.html in it, or with a folder for each version)'
      if (-not $src) { return @{ cancelled = $true } }
      $leaf = Split-Path -Leaf $src
      if ($body.name) { $leaf = Clean-Name $body.name }
      $dest = Join-Path $into $leaf
      if (Test-Path -LiteralPath $dest) { Fail 409 "There is already a folder called $leaf there." }
      $hasIndex = (Test-Path -LiteralPath (Join-Path $src 'index.html')) -or
        @(Get-ChildItem -LiteralPath $src -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'index.html') }).Count -gt 0
      if (-not $hasIndex) { Fail 400 'That folder has no index.html (and no folders with one), so it is not a web game.' }
      Copy-Item -LiteralPath $src -Destination $dest -Recurse
      $rel = $dest.Substring($gamesDir.Length + 1) -replace '\\', '/'
      return @{ ok = $true; path = $rel; output = (Update-Games) }
    }
    '^POST /local/games/folder$' {
      # A new game folder: a folder with folder.txt in it, and a cover picture if one is picked.
      $into = if ($body.into) { Inside $gamesDir $body.into } else { $gamesDir }
      $name = Clean-Name $body.name
      $dest = Join-Path $into $name
      if (Test-Path -LiteralPath $dest) { Fail 409 "There is already a folder called $name there." }
      New-Item -ItemType Directory -Path $dest | Out-Null
      [IO.File]::WriteAllText((Join-Path $dest 'folder.txt'), "This folder is a game folder on the Games page.`r`n", $utf8)
      $src = Pick-Image "Pick a cover picture for $name (or Cancel to add one later)"
      if ($src) { Copy-Cover $src $dest | Out-Null }
      return @{ ok = $true; output = (Update-Games) }
    }
    '^POST /local/games/move$' {
      # Move a game or game folder into a game folder (or back to the top). Names and pictures are kept.
      $src = Inside $gamesDir $body.path
      $into = if ($body.into) { Inside $gamesDir $body.into } else { $gamesDir }
      if ($into.StartsWith($src + '\', [StringComparison]::OrdinalIgnoreCase) -or $into -eq $src) { Fail 400 'A folder can''t go inside itself.' }
      $dest = Join-Path $into (Split-Path -Leaf $src)
      if ($dest -eq $src) { return @{ ok = $true; path = $body.path } }
      if (Test-Path -LiteralPath $dest) { Fail 409 'There is already a folder with that name there.' }
      Move-Item -LiteralPath $src -Destination $dest
      return @{ ok = $true; path = ($dest.Substring($gamesDir.Length + 1) -replace '\\', '/'); output = (Update-Games) }
    }
    '^POST /local/games/delete$' {
      $p = Inside $gamesDir $body.path
      if ($p -eq [IO.Path]::GetFullPath($gamesDir)) { Fail 400 'Bad path.' }
      To-Recycle $p
      return @{ ok = $true; output = (Update-Games) }
    }

    # ---------------- tab presets
    '^GET /local/tabs$' {
      $f = Join-Path $presetsDir 'presets.json'
      $presets = @()
      if (Test-Path -LiteralPath $f) { $presets = @(([IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json).presets) }
      $folders = @(Get-ChildItem -LiteralPath $presetsDir -Directory -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
      return @{ presets = $presets; folders = $folders }
    }
    '^POST /local/tabs/add$' {
      $name = Clean-Name $body.name
      $dest = Inside $presetsDir $name
      if (Test-Path -LiteralPath $dest) { Fail 409 'There is already a tab with that name.' }
      $src = Pick-Image "Pick the icon for $name"
      if (-not $src) { return @{ cancelled = $true } }
      New-Item -ItemType Directory -Path $dest | Out-Null
      Copy-Item -LiteralPath $src -Destination (Join-Path $dest (Split-Path -Leaf $src))
      return @{ ok = $true; output = (Update-Tabs) }
    }
    '^POST /local/tabs/rename$' {
      $from = Inside $presetsDir (Clean-Name $body.from)
      $to = Clean-Name $body.to
      if (-not (Test-Path -LiteralPath $from)) { Fail 404 'That tab is gone. Reload.' }
      if ($to -cne $body.from) {
        if (Test-Path -LiteralPath (Inside $presetsDir $to)) {
          if ($to.ToLower() -ne ([string]$body.from).ToLower()) { Fail 409 'There is already a tab with that name.' }
          # Only the capitals changed: Windows needs a stop in between.
          Rename-Item -LiteralPath $from -NewName ($to + '.renaming')
          $from = Inside $presetsDir ($to + '.renaming')
        }
        Rename-Item -LiteralPath $from -NewName $to
      }
      return @{ ok = $true; output = (Update-Tabs) }
    }
    '^POST /local/tabs/icon$' {
      $dir = Inside $presetsDir (Clean-Name $body.name)
      $src = Pick-Image "Pick the new icon for $($body.name)"
      if (-not $src) { return @{ cancelled = $true } }
      $old = @(Get-ChildItem -LiteralPath $dir -File -Recurse -Depth 1 | Where-Object { $imageExt -contains $_.Extension.ToLower() })
      $tmp = Join-Path $env:TEMP ('wdpanel-' + [guid]::NewGuid().ToString('N') + [IO.Path]::GetExtension($src))
      Copy-Item -LiteralPath $src -Destination $tmp
      foreach ($o in $old) { To-Recycle $o.FullName }
      Move-Item -LiteralPath $tmp -Destination (Join-Path $dir (Split-Path -Leaf $src))
      return @{ ok = $true; output = (Update-Tabs) }
    }
    '^POST /local/tabs/delete$' {
      $dir = Inside $presetsDir (Clean-Name $body.name)
      To-Recycle $dir
      return @{ ok = $true; output = (Update-Tabs) }
    }
    '^POST /local/tabs/scan$' { return @{ ok = $true; output = (Update-Tabs) } }

    # ---------------- publish (commit and push the Games and Tab Presets changes)
    '^GET /local/changes$' {
      if (-not (Find-Git)) { return @{ git = $false; files = @() } }
      $r = Git (@('status', '--porcelain', '-uall', '--') + $publishPaths)
      $files = @($r.out -split "`n" | Where-Object { $_.Trim() } | ForEach-Object { $_.TrimEnd().Substring(3).Trim('"') })
      return @{ git = $true; files = $files }
    }
    '^POST /local/publish$' {
      $msg = ([string]$body.message).Trim()
      if (-not $msg) { $msg = 'Update games and tabs from WineDog Panel' }
      $log = @()
      $r = Git (@('add', '-A', '--') + $publishPaths); $log += $r.out
      $r = Git @('commit', '-m', $msg, '--', 'Games', 'Tab Presets'); $log += $r.out
      if ($r.code -ne 0 -and $r.out -notmatch 'nothing to commit|no changes added|nothing added') { return @{ ok = $false; step = 'commit'; output = ($log -join "`n") } }
      $r = Git @('push'); $log += $r.out
      if ($r.code -ne 0) {
        # git here can't sign in to GitHub: let GitHub Desktop do the push.
        try { Start-Process ('x-github-client://openLocalRepo/' + [Uri]::EscapeDataString($root)) } catch { }
        return @{ ok = $false; step = 'push'; output = ($log -join "`n") }
      }
      return @{ ok = $true; output = ($log -join "`n") }
    }
    '^POST /local/github-desktop$' {
      Start-Process ('x-github-client://openLocalRepo/' + [Uri]::EscapeDataString($root))
      return @{ ok = $true }
    }
  }
  Fail 404 'Not found'
}

# ------------------------------------------------------------------ Worker pass-through
# The panel's category and people calls go to the Worker from here, so the Worker
# doesn't need to allow the panel's address.
function Remote($ctx, $path) {
  if (-not $api) { Fail 500 'No Worker address in assets\config.js.' }
  $req = $ctx.Request
  $url = $api + $path + $req.Url.Query
  $w = [Net.HttpWebRequest]::Create($url)
  $w.Method = $req.HttpMethod
  $w.UserAgent = 'WineDogPanel'
  $w.Headers.Add('Origin', 'https://winedog.site')
  $auth = $req.Headers['X-Auth']
  if ($auth) { $w.Headers.Add('Authorization', $auth) }
  if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'DELETE') {
    $w.ContentType = 'application/json'
    $ms = New-Object IO.MemoryStream
    $req.InputStream.CopyTo($ms)
    $bytes = $ms.ToArray()
    $w.ContentLength = $bytes.Length
    $s = $w.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
  }
  try { $res = $w.GetResponse() } catch [Net.WebException] {
    $res = $_.Exception.Response
    if (-not $res) { Fail 502 "Can't reach the WineDog Worker: $($_.Exception.Message)" }
  }
  $sr = New-Object IO.StreamReader($res.GetResponseStream(), $utf8)
  $text = $sr.ReadToEnd(); $sr.Close()
  $code = [int]$res.StatusCode
  $res.Close()
  return @{ status = $code; text = $text }
}

# ------------------------------------------------------------------ server

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8';
  '.json' = 'application/json; charset=utf-8'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg';
  '.gif' = 'image/gif'; '.webp' = 'image/webp'; '.svg' = 'image/svg+xml'; '.ico' = 'image/x-icon'; '.avif' = 'image/avif'
}

function Send($ctx, $status, $type, [byte[]]$bytes) {
  $r = $ctx.Response
  $r.StatusCode = $status
  $r.ContentType = $type
  $r.Headers['Cache-Control'] = 'no-store'
  $r.ContentLength64 = $bytes.Length
  $r.OutputStream.Write($bytes, 0, $bytes.Length)
  $r.OutputStream.Close()
}
function Send-Json($ctx, $status, $obj) {
  $text = if ($obj -is [string]) { $obj } else { $obj | ConvertTo-Json -Depth 8 -Compress }
  Send $ctx $status 'application/json; charset=utf-8' $utf8.GetBytes($text)
}
function Send-File($ctx, $file) {
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { Send-Json $ctx 404 @{ error = 'Not found' }; return }
  $type = $mime[[IO.Path]::GetExtension($file).ToLower()]
  if (-not $type) { $type = 'application/octet-stream' }
  Send $ctx 200 $type ([IO.File]::ReadAllBytes($file))
}

# A random key the panel page has to send back, so other web pages can't use this server.
$key = [guid]::NewGuid().ToString('N')
$listener = $null; $port = 0
foreach ($try in 1..30) {
  $port = Get-Random -Minimum 47100 -Maximum 47900
  $l = New-Object Net.HttpListener
  $l.Prefixes.Add("http://localhost:$port/")
  try { $l.Start(); $listener = $l; break } catch { $l.Close() }
}
if (-not $listener) {
  [System.Windows.Forms.MessageBox]::Show("WineDog Panel couldn't start its local server.", 'WineDog Panel') | Out-Null
  exit 1
}

$start = "http://localhost:$port/?k=$key"
$browser = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if ($browser) {
  $userData = Join-Path $env:LOCALAPPDATA 'WineDogPanel'
  Start-Process -FilePath $browser -ArgumentList @("--app=$start", "--user-data-dir=`"$userData`"", '--window-size=1280,860', '--no-first-run', '--no-default-browser-check')
} else {
  Start-Process $start
}

# Stops when the panel says goodbye, or when it hasn't been heard from for a while.
$lastSeen = Get-Date
$byeAt = $null
while ($listener.IsListening) {
  $pending = $listener.BeginGetContext($null, $null)
  while (-not $pending.AsyncWaitHandle.WaitOne(1000)) {
    $quiet = ((Get-Date) - $lastSeen).TotalSeconds
    if (($byeAt -and ((Get-Date) - $byeAt).TotalSeconds -gt 8) -or $quiet -gt 180) { $listener.Stop(); break }
  }
  if (-not $listener.IsListening) { break }
  $ctx = $listener.EndGetContext($pending)
  $lastSeen = Get-Date; $byeAt = $null
  $req = $ctx.Request
  $path = [Uri]::UnescapeDataString($req.Url.AbsolutePath)
  try {
    if ($path -eq '/' -or $path -eq '/index.html') { Send-File $ctx (Join-Path $appDir 'index.html'); continue }
    if ($path -match '^/app/([\w.-]+)$') { Send-File $ctx (Join-Path $appDir $Matches[1]); continue }
    if ($path -eq '/favicon.ico') { Send-File $ctx (Join-Path $root 'favicon.ico'); continue }
    if ($path -eq '/icon.png') { Send-File $ctx (Join-Path $root 'assets\icon-192.png'); continue }
    # Pictures of games and tabs, for the panel's thumbnails.
    if ($path.StartsWith('/Games/')) { Send-File $ctx (Inside $gamesDir $path.Substring(7)); continue }
    if ($path.StartsWith('/Tab Presets/')) { Send-File $ctx (Inside $presetsDir $path.Substring(13)); continue }

    if ($req.Headers['X-Panel-Key'] -ne $key) { Send-Json $ctx 403 @{ error = 'Open the panel from the WineDog Panel app.' }; continue }
    if ($path -eq '/local/bye') { $byeAt = Get-Date; Send-Json $ctx 200 @{ ok = $true }; continue }
    if ($path.StartsWith('/remote/')) {
      $r = Remote $ctx $path.Substring(7)
      Send-Json $ctx $r.status $r.text
      continue
    }
    if ($path.StartsWith('/local/')) {
      $body = $null
      if ($req.HasEntityBody) {
        $sr = New-Object IO.StreamReader($req.InputStream, $utf8)
        $text = $sr.ReadToEnd(); $sr.Close()
        if ($text) { $body = $text | ConvertFrom-Json }
      }
      if (-not $body) { $body = New-Object PSObject }
      $q = @{}
      foreach ($k in $req.QueryString.AllKeys) { if ($k) { $q[$k] = $req.QueryString[$k] } }
      $result = Local-Route $req.HttpMethod $path $q $body
      Send-Json $ctx 200 $result
      continue
    }
    Send-Json $ctx 404 @{ error = 'Not found' }
  } catch {
    $msg = $_.Exception.Message
    $status = 500
    if ($msg -match '^HTTP(\d+)\|(.*)$') { $status = [int]$Matches[1]; $msg = $Matches[2] }
    try { Send-Json $ctx $status @{ error = $msg } } catch { }
  }
}
