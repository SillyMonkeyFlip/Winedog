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

# Rewrites the paths in games.json after a folder in Games moved from $old to $new ('' is the top),
# so names, pictures, emoji, colors and places of everything inside it are kept.
function Move-Paths($data, $old, $new) {
  $fix = {
    param($p)
    if ($p -eq $old) { return $new }
    if ($p -and $p.StartsWith($old + '/')) { $rest = $p.Substring($old.Length + 1); if ($new) { return "$new/$rest" } else { return $rest } }
    return $p
  }
  foreach ($x in @($data.games) + @($data.folders)) {
    if (-not $x) { continue }
    $x.path = & $fix $x.path
    if ($x.PSObject.Properties.Name -contains 'folder') {
      $f = & $fix $x.folder
      if ($f) { $x.folder = $f } else { $x.PSObject.Properties.Remove('folder') }
    }
  }
}
# Moves one game or game folder (path inside Games) into a game folder ('' is the top). Returns its new path.
function Move-Item-To($data, $rel, $intoRel) {
  # A game in a version folder ("Baldis/1.4") moves with its versions folder ("Baldis").
  $item = @($data.games) | Where-Object { $_ -and $_.path -eq $rel } | Select-Object -First 1
  $isGame = [bool]$item
  if ($item) {
    $parent = if ($rel.Contains('/')) { $rel -replace '/[^/]+$', '' } else { '' }
    $homeDir = if ($item.folder) { [string]$item.folder } else { '' }
    if ($parent -ne $homeDir) { $rel = $parent }
  }
  $src = Inside $gamesDir $rel
  $into = if ($intoRel) { Inside $gamesDir $intoRel } else { $gamesDir }
  if ($into.StartsWith($src + '\', [StringComparison]::OrdinalIgnoreCase) -or $into -eq $src) { Fail 400 'A folder can''t go inside itself.' }
  $leaf = Split-Path -Leaf $src
  $dest = Join-Path $into $leaf
  $newRel = if ($intoRel) { "$intoRel/$leaf" } else { $leaf }
  if ($dest -eq $src) { if ($isGame) { return $item.path } else { return $rel } }
  if (Test-Path -LiteralPath $dest) { Fail 409 "There is already a folder called $leaf there." }
  Move-Item -LiteralPath $src -Destination $dest
  # The entries that sat straight in the old place: the item itself, or the versions in a versions folder.
  $direct = @(@($data.games) + @($data.folders) | Where-Object { $_ -and ($_.path -eq $rel -or ($isGame -and $_.path.StartsWith($rel + '/') -and -not ($_.path.Substring($rel.Length + 1)).Contains('/'))) })
  Move-Paths $data $rel $newRel
  foreach ($x in $direct) {
    if ($intoRel) { Set-Prop $x 'folder' $intoRel } else { $x.PSObject.Properties.Remove('folder') }
    $x.PSObject.Properties.Remove('order')   # it goes to the end of its new folder
  }
  if ($isGame -and $item.path -ne $newRel) { return $item.path }
  return $newRel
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
# How big each commit part is, and how many tries each push gets. (WINEDOG_PART_MB and WINEDOG_PUSH_TRIES change them, for testing.)
$PartMB = 40; if ($env:WINEDOG_PART_MB) { $PartMB = [double]$env:WINEDOG_PART_MB }
$PushTries = 4; if ($env:WINEDOG_PUSH_TRIES) { $PushTries = [int]$env:WINEDOG_PUSH_TRIES }
$publishPaths = @('Games', 'Tab Presets')

# ------------------------------------------------------------------ publishing
# Publishing runs in the background so a big push can take as long as it needs while the panel shows
# how far it got. Big changes are committed in parts of about $PartMB MB, and each part is pushed on its
# own, with a few tries if the connection drops. Parts that made it stay online, so "Publish" again
# carries on from where it stopped.
$pub = [hashtable]::Synchronized(@{ running = $false; text = ''; result = $null })
$pubPs = $null
$publishJob = {
  param($git, $root, $msg, $st, $paths, $PartMB, $Tries)
  $ErrorActionPreference = 'Stop'
  $utf8 = New-Object System.Text.UTF8Encoding $false
  $log = New-Object System.Collections.Generic.List[string]
  function Say($t) { $st.text = $t }
  function Quote($s) {
    if ($s -and $s -notmatch '[\s"]') { return $s }
    return '"' + (($s -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
  }
  # Runs git and returns its exit code and output (UTF-8, so names with accents come through right).
  function G([string[]]$a, [switch]$Quiet) {
    $psi = New-Object Diagnostics.ProcessStartInfo $git
    $psi.Arguments = (@('-C', $root) + $a | ForEach-Object { Quote $_ }) -join ' '
    $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = $utf8; $psi.StandardErrorEncoding = $utf8
    $psi.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'
    $p = [Diagnostics.Process]::Start($psi)
    $err = $p.StandardError.ReadToEndAsync()
    $out = $p.StandardOutput.ReadToEnd()
    $p.WaitForExit()
    $text = ($out + $err.Result).TrimEnd()
    if (-not $Quiet -and $text) { $log.Add($text) }
    return @{ code = $p.ExitCode; out = $out; text = $text }
  }
  function MB($n) { return ('{0:0.#} MB' -f ($n / 1MB)) }
  # What kind of push failure this is. Only connection trouble is worth trying again.
  function Why($t) {
    if ($t -match "GH001|exceeds GitHub's file size limit|Large files detected") { return 'bigfile' }
    if ($t -match 'Authentication failed|could not read Username|Permission to .* denied|returned error: 403|terminal prompts disabled|Invalid username or password') { return 'auth' }
    if ($t -match '\[rejected\]|non-fast-forward|fetch first|Updates were rejected') { return 'behind' }
    if ($t -match "couldn't find remote ref") { return 'noref' }
    if ($t -match 'Repository not found|does not appear to be a git repository') { return 'remote' }
    return 'net'
  }
  function Finish($ok, $step, $message) {
    $st.result = @{ ok = $ok; step = $step; message = $message; output = ($log -join "`n") }
  }
  $netOpts = @('-c', 'http.version=HTTP/1.1', '-c', 'http.postBuffer=524288000', '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=60')
  # Runs a network git command up to $Tries times, waiting longer after each dropped try.
  function With-Tries($what, [string[]]$a) {
    $waits = @(10, 30, 60, 120)
    for ($i = 1; $i -le $Tries; $i++) {
      Say ($what + $(if ($i -gt 1) { " (try $i of $Tries)" } else { '' }) + '...')
      $r = G ($netOpts + $a)
      if ($r.code -eq 0) { return @{ ok = $true } }
      $why = Why $r.text
      if ($why -ne 'net' -or $i -eq $Tries) { return @{ ok = $false; why = $why; text = $r.text } }
      $w = $waits[[Math]::Min($i - 1, $waits.Count - 1)]
      for ($s = $w; $s -gt 0; $s--) { Say "$what didn't go through (the connection dropped). Trying again in $s s..."; Start-Sleep 1 }
    }
  }

  try {
    # ---- 1. commit the changes, in parts
    Say 'Looking at what changed...'
    $r = G (@('--literal-pathspecs', 'status', '--porcelain', '-z', '-uall', '--no-renames', '--') + $paths) -Quiet
    if ($r.code -ne 0) { $log.Add($r.text); Finish $false 'commit' "git couldn't read the changes. See the details below."; return }
    $units = @()
    foreach ($e in ($r.out -split "`0")) {
      if ($e.Length -lt 4) { continue }
      $rel = $e.Substring(3)
      $full = Join-Path $root $rel
      $size = 0
      if (Test-Path -LiteralPath $full -PathType Leaf) { $size = (Get-Item -LiteralPath $full -Force).Length }
      # staged: the deletion is already in git's list, so 'git add' has nothing to match for it.
      $units += [pscustomobject]@{ path = $rel; size = [long]$size; staged = ($e[0] -eq 'D') }
    }
    $big = @($units | Where-Object { $_.size -gt 100MB })
    if ($big.Count) {
      Finish $false 'check' ("GitHub doesn't take files over 100 MB, so nothing was published. Make these smaller or remove them, then Publish again:`n" +
        (($big | ForEach-Object { "  $($_.path) ($(MB $_.size))" }) -join "`n"))
      return
    }
    $parts = New-Object System.Collections.Generic.List[object]
    $cur = New-Object System.Collections.Generic.List[object]; $curSize = 0
    foreach ($u in ($units | Sort-Object path)) {
      if ($cur.Count -and ($curSize + $u.size) -gt ($PartMB * 1MB)) { $parts.Add($cur); $cur = New-Object System.Collections.Generic.List[object]; $curSize = 0 }
      $cur.Add($u); $curSize += $u.size
    }
    if ($cur.Count) { $parts.Add($cur) }
    $list = Join-Path ([IO.Path]::GetTempPath()) ('winedog-publish-' + [guid]::NewGuid().ToString('N') + '.txt')
    try {
      for ($i = 0; $i -lt $parts.Count; $i++) {
        $part = $parts[$i]
        $n = $parts.Count
        $size = ($part | Measure-Object size -Sum).Sum
        Say $(if ($n -gt 1) { "Saving part $($i + 1) of $n ($(MB $size))..." } else { 'Saving the changes...' })
        $spec = @("--pathspec-from-file=$list", '--pathspec-file-nul')
        $add = @($part | Where-Object { -not $_.staged } | ForEach-Object { $_.path })
        if ($add.Count) {
          [IO.File]::WriteAllText($list, (($add -join "`0") + "`0"), $utf8)
          $r = G (@('--literal-pathspecs', 'add', '-A') + $spec)
          if ($r.code -ne 0) { Finish $false 'commit' "git couldn't save the changes. See the details below."; return }
        }
        [IO.File]::WriteAllText($list, ((@($part | ForEach-Object { $_.path }) -join "`0") + "`0"), $utf8)
        $m = if ($n -gt 1) { "$msg (part $($i + 1) of $n)" } else { $msg }
        $r = G (@('--literal-pathspecs', 'commit', '-m', $m) + $spec)
        if ($r.code -ne 0 -and $r.text -notmatch 'nothing to commit|no changes added|nothing added') { Finish $false 'commit' "git couldn't save the changes. See the details below."; return }
      }
    } finally { Remove-Item -LiteralPath $list -ErrorAction SilentlyContinue }

    # ---- 2. push the saved commits one at a time
    $branch = (G @('symbolic-ref', '--short', '-q', 'HEAD') -Quiet).out.Trim()
    if (-not $branch) { Finish $false 'push' 'The Winedog folder isn''t on a branch right now, so there''s nowhere to push. Open GitHub Desktop and switch to main.'; return }
    $remote = (G @('config', "branch.$branch.remote") -Quiet).out.Trim(); if (-not $remote) { $remote = 'origin' }
    $merge = (G @('config', "branch.$branch.merge") -Quiet).out.Trim(); if (-not $merge) { $merge = "refs/heads/$branch" }
    $name = $merge -replace '^refs/heads/', ''
    $f = With-Tries 'Checking GitHub' @('fetch', '--no-tags', $remote, $name)
    # A branch GitHub doesn't have yet ('noref') just gets pushed whole.
    if (-not $f.ok) {
      if ($f.why -eq 'net') { Finish $false 'push' "Couldn't reach GitHub after $Tries tries. Your changes are saved on this computer. Check the internet connection and click Publish again."; return }
    } else {
      $behind = (G @('rev-list', '--count', "HEAD..FETCH_HEAD") -Quiet).out.Trim()
      if ($behind -and [int]$behind -gt 0) {
        Finish $false 'behind' "GitHub has newer changes than this computer, so it won't take the push yet. Your changes are saved. In GitHub Desktop click Fetch origin, then Pull origin, then Publish again here."
        return
      }
    }
    $tracking = "refs/remotes/$remote/$name"
    $hasTracking = (G @('rev-parse', '-q', '--verify', $tracking) -Quiet).code -eq 0
    $todo = @()
    if ($hasTracking) { $todo = @((G @('rev-list', '--reverse', "$tracking..HEAD") -Quiet).out -split "`n" | Where-Object { $_.Trim() } | ForEach-Object { $_.Trim() }) }
    else { $todo = @('HEAD') }
    if (-not $todo.Count) { Finish $true 'done' 'Everything is already online.'; return }
    for ($i = 0; $i -lt $todo.Count; $i++) {
      $what = if ($todo.Count -gt 1) { "Pushing part $($i + 1) of $($todo.Count) to GitHub" } else { 'Pushing to GitHub' }
      $p = With-Tries $what @('push', $remote, "$($todo[$i]):refs/heads/$name")
      if (-not $p.ok) {
        $done = if ($i) { " $i of $($todo.Count) parts are already online." } else { '' }
        switch ($p.why) {
          'auth'    { Finish $false 'push' "GitHub didn't accept the sign-in from this computer.$done GitHub Desktop is opening: click Push origin there (sign in again in GitHub Desktop if it asks)." }
          'behind'  { Finish $false 'behind' "GitHub has newer changes than this computer.$done In GitHub Desktop click Fetch origin, then Pull origin, then Publish again here." }
          'bigfile' { Finish $false 'push' "GitHub turned the push down because a file is over 100 MB.$done See the details below for which file." }
          'remote'  { Finish $false 'push' "GitHub couldn't find the Winedog repository. Check you're signed in to the right account in GitHub Desktop." }
          default   { Finish $false 'push' "The connection to GitHub kept dropping, even after $Tries tries.$done The rest is saved on this computer: check the internet connection and click Publish again to carry on." }
        }
        return
      }
    }
    if ($hasTracking) { G @('update-ref', $tracking, 'HEAD') -Quiet | Out-Null }
    Finish $true 'done' $(if ($todo.Count -gt 1) { "Published in $($todo.Count) parts." } else { 'Published.' })
  } catch {
    $log.Add($_.Exception.Message)
    Finish $false 'error' "Publishing stopped because of an error. See the details below."
  } finally { $st.running = $false }
}
function Start-Publish($msg) {
  if ($pub.running) { return }
  if ($script:pubPs) { try { $script:pubPs.Dispose() } catch { } }
  $pub.running = $true; $pub.text = 'Starting...'; $pub.result = $null
  $ps = [powershell]::Create()
  $ps.Runspace = [runspacefactory]::CreateRunspace(); $ps.Runspace.Open()
  [void]$ps.AddScript($publishJob.ToString()).AddArgument((Find-Git)).AddArgument($root).AddArgument($msg).AddArgument($pub).AddArgument($publishPaths).AddArgument($PartMB).AddArgument($PushTries)
  [void]$ps.BeginInvoke()
  $script:pubPs = $ps
}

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
      if ($isFolder) {
        foreach ($k in 'emoji', 'color') {
          if ($null -ne $body.$k) {
            $v = ([string]$body.$k).Trim()
            if ($k -eq 'color' -and $v -and $v -notmatch '^#[0-9a-fA-F]{6}$') { Fail 400 'Bad color.' }
            if ($v.Length -gt 16) { Fail 400 'That emoji is too long.' }
            if ($v) { Set-Prop $g $k $v } else { $g.PSObject.Properties.Remove($k) }
          }
        }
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
    '^POST /local/games/github$' {
      # Add a game from a public GitHub repository: downloads it as a zip, finds the folder with the
      # game's index.html in it and copies that into Games. A game that uses WebXR is marked VR by
      # itself; "vr" marks it VR when that isn't found.
      $u = ([string]$body.url).Trim()
      $m = [regex]::Match($u, '^(?:https?://)?(?:www\.)?github\.com/([\w.-]+)/([\w.-]+?)(?:\.git)?(?:/(?:tree|blob)/([^/?#]+)(/[^?#]*)?)?/?(?:[?#].*)?$')
      if (-not $m.Success) { Fail 400 'That isn''t a GitHub repository link. It should look like https://github.com/someone/some-game' }
      $owner = $m.Groups[1].Value; $repo = $m.Groups[2].Value
      $ref = if ($m.Groups[3].Success) { $m.Groups[3].Value } else { 'HEAD' }
      $sub = if ($m.Groups[4].Success) { [Uri]::UnescapeDataString($m.Groups[4].Value.Trim('/')) } else { '' }
      if ($sub -and [IO.Path]::GetFileName($sub) -match '\.html?$') { $sub = Split-Path -Parent $sub }
      $name = Clean-Name $(if ($body.name -and ([string]$body.name).Trim()) { $body.name } else { $repo })
      $into = if ($body.into) { Inside $gamesDir $body.into } else { $gamesDir }
      $dest = Join-Path $into $name
      if (Test-Path -LiteralPath $dest) { Fail 409 "There is already a folder called $name there. Type another name." }

      $tmp = Join-Path ([IO.Path]::GetTempPath()) ('winedog-gh-' + [guid]::NewGuid().ToString('N'))
      New-Item -ItemType Directory -Path $tmp | Out-Null
      try {
        $zip = Join-Path $tmp 'repo.zip'
        $wc = New-Object Net.WebClient
        $wc.Headers['User-Agent'] = 'WineDogPanel'
        try { $wc.DownloadFile("https://github.com/$owner/$repo/archive/$ref.zip", $zip) }
        catch {
          $code = 0; try { $code = [int]$_.Exception.InnerException.Response.StatusCode } catch { }
          if ($code -eq 404) { Fail 404 ("GitHub has no public repository at github.com/$owner/$repo" + $(if ($ref -ne 'HEAD') { " with a branch called $ref" } else { '' }) + '. Check the link, and that the repository is public.') }
          Fail 502 "Couldn't download it from GitHub: $($_.Exception.InnerException.Message)"
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $out = Join-Path $tmp 'x'
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $out)
        $top = Get-ChildItem -LiteralPath $out -Directory | Select-Object -First 1
        if (-not $top) { Fail 400 'The download from GitHub was empty.' }
        $base = $top.FullName
        if ($sub) {
          $base = Join-Path $base ($sub -replace '/', '\')
          if (-not (Test-Path -LiteralPath $base -PathType Container)) { Fail 404 "The repository has no folder called $sub." }
        }
        # The game's folder: this one if it has index.html, then the usual build folders, then the
        # index.html nearest the top.
        $game = $null
        foreach ($c in @('', 'docs', 'dist', 'build', 'public', 'www', 'web', 'WebGL', 'Build')) {
          $d = if ($c) { Join-Path $base $c } else { $base }
          if (Test-Path -LiteralPath (Join-Path $d 'index.html') -PathType Leaf) { $game = $d; break }
        }
        if (-not $game) {
          $found = Get-ChildItem -LiteralPath $base -Recurse -File -Filter 'index.html' -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notmatch '\\(node_modules|\.github)\\' } |
            Sort-Object { ($_.FullName -split '\\').Count } | Select-Object -First 1
          if ($found) { $game = $found.DirectoryName }
        }
        if (-not $game) { Fail 400 ($(if ($sub) { "The folder $sub" } else { 'That repository' }) + ' has no index.html, so it isn''t a web game that can run in the browser. (Games that need building first have to be built, then added with "Add game".)') }
        $files = @(Get-ChildItem -LiteralPath $game -Recurse -File -Force | Where-Object { $_.FullName -notmatch '\\\.git(hub)?\\' })
        $big = @($files | Where-Object { $_.Length -gt 100MB })
        if ($big.Count -and -not $body.link) { Fail 400 ("GitHub can't hold files over 100 MB, so this game couldn't be published. Too big: " + (($big | ForEach-Object { $_.Name }) -join ', ')) }
        # VR: a game that asks for WebXR (navigator.xr, immersive-vr, A-Frame, three.js renderer.xr, Unity WebXR).
        $vrFound = $false
        foreach ($f in ($files | Where-Object { $_.Extension -match '^\.(html?|js|mjs)$' -and $_.Length -lt 8MB } | Select-Object -First 300)) {
          $t = [IO.File]::ReadAllText($f.FullName)
          if ($t -match "navigator\.xr|immersive-vr|<a-scene|aframe(\.min)?\.js|renderer\.xr|\.xr\.enabled|WebXRManager|webxr") { $vrFound = $true; break }
        }
        $vr = $vrFound -or [bool]$body.vr
        $linkUrl = $null
        if ($body.link) {
          # Link only: the game stays on GitHub. Its folder here just holds a small index.html that opens it
          # from there, so it works like any other game on the site (categories, VR, Special).
          $inRepo = ''
          if ($game.Length -gt $top.FullName.Length) { $inRepo = $game.Substring($top.FullName.Length + 1) -replace '\\', '/' }
          $webPath = (@($inRepo -split '/' | Where-Object { $_ } | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/')
          if ($webPath) { $webPath += '/' }
          # Its GitHub Pages site if it has one (that follows the owner's updates), otherwise the files
          # straight from the repository through githack, fixed to today's version.
          $low = $owner.ToLower()
          $pages = if ($repo -ieq "$low.github.io") { "https://$low.github.io/$webPath" } else { "https://$low.github.io/$repo/$webPath" }
          try {
            $q = [Net.HttpWebRequest]::Create($pages + 'index.html'); $q.Method = 'HEAD'; $q.UserAgent = 'WineDogPanel'; $q.Timeout = 15000
            $res = $q.GetResponse(); if ([int]$res.StatusCode -eq 200) { $linkUrl = $pages }; $res.Close()
          } catch { }
          if (-not $linkUrl) {
            $sha = $null
            try {
              $wc2 = New-Object Net.WebClient; $wc2.Headers['User-Agent'] = 'WineDogPanel'
              $sha = ($wc2.DownloadString("https://api.github.com/repos/$owner/$repo/commits/$ref") | ConvertFrom-Json).sha
            } catch { }
            if (-not $sha) { Fail 502 'Couldn''t ask GitHub which version to link to. Try again in a minute, or add it without "Link only".' }
            $linkUrl = "https://rawcdn.githack.com/$owner/$repo/$sha/${webPath}index.html"
          }
          New-Item -ItemType Directory -Path $dest | Out-Null
          $title = [Net.WebUtility]::HtmlEncode($name); $src = [Net.WebUtility]::HtmlEncode($linkUrl)
          # VR games go to the game's own page (WebXR is happiest there); the rest open inside this one.
          $open = if ($vr) { "<script>location.replace(document.querySelector('iframe').src)</script>" } else { "<script>document.querySelector('iframe').focus()</script>" }
          $html = @"
<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>$title</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<!-- Made by WineDog Panel. This game isn't stored on WineDog: it loads from GitHub (github.com/$owner/$repo). -->
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style>
</head><body>
<iframe src="$src" allow="fullscreen; autoplay; gamepad; clipboard-read; clipboard-write; xr-spatial-tracking" allowfullscreen></iframe>
$open
</body></html>
"@
          [IO.File]::WriteAllText((Join-Path $dest 'index.html'), $html, $utf8)
          [IO.File]::WriteAllText((Join-Path $dest 'link.txt'), "This game loads from $linkUrl`r`n(github.com/$owner/$repo). Only its picture is kept here.`r`n", $utf8)
          # Its picture, for the tile on the Games page.
          $pic = Get-ChildItem -LiteralPath $game -File | Where-Object { $imageExt -contains $_.Extension.ToLower() -and $_.Length -lt 3MB } |
            Sort-Object { if ($_.BaseName -match '^(cover|icon|logo|thumb)') { 0 } elseif ($_.BaseName -match 'favicon') { 2 } else { 1 } } | Select-Object -First 1
          if ($pic) { Copy-Cover $pic.FullName $dest | Out-Null }
        } else {
          New-Item -ItemType Directory -Path $dest | Out-Null
          Get-ChildItem -LiteralPath $game -Force | Where-Object { $_.Name -notin '.git', '.github' } |
            ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $dest -Recurse -Force }
        }
        if ($vr) { [IO.File]::WriteAllText((Join-Path $dest 'vr.txt'), "This is a VR (WebXR) game. On a VR headset it shows in the VR tab.`r`n", $utf8) }
        [IO.File]::WriteAllText((Join-Path $dest 'source.txt'), "Added from https://github.com/$owner/$repo with WineDog Panel.`r`n", $utf8)
      } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
      $rel = $dest.Substring($gamesDir.Length + 1) -replace '\\', '/'
      return @{ ok = $true; path = $rel; vr = $vr; vrFound = $vrFound; link = $linkUrl; output = (Update-Games) }
    }
    '^POST /local/games/folder$' {
      # A new game folder: a folder with folder.txt in it, and a cover picture if one is picked.
      $into = if ($body.into) { Inside $gamesDir $body.into } else { $gamesDir }
      $name = Clean-Name $body.name
      $dest = Join-Path $into $name
      if (Test-Path -LiteralPath $dest) { Fail 409 "There is already a folder called $name there." }
      New-Item -ItemType Directory -Path $dest | Out-Null
      [IO.File]::WriteAllText((Join-Path $dest 'folder.txt'), "This folder is a game folder on the Games page.`r`n", $utf8)
      if ($body.pick -ne $false) {
        $src = Pick-Image "Pick a cover picture for $name (or Cancel to add one later)"
        if ($src) { Copy-Cover $src $dest | Out-Null }
      }
      $rel = $dest.Substring($gamesDir.Length + 1) -replace '\\', '/'
      return @{ ok = $true; path = $rel; output = (Update-Games) }
    }
    '^POST /local/games/move$' {
      # Move games and game folders into a game folder (or back to the top). Names, pictures and
      # everything inside them are kept. "paths" moves several at once ("path" moves one).
      $paths = @(if ($body.paths) { $body.paths } else { $body.path }) | Where-Object { $_ }
      $into = [string]$body.into
      $data = Read-Games
      $moved = [ordered]@{}; $err = $null
      foreach ($p in $paths) {
        try { $moved[[string]$p] = Move-Item-To $data ([string]$p) $into }
        catch { $err = $_.Exception.Message; break }
      }
      Write-Games $data
      $out = Update-Games
      if ($err) {
        $m = if ($err -match '^HTTP\d+\|(.*)$') { $Matches[1] } else { $err }
        Fail 409 $(if ($moved.Count) { "Moved $($moved.Count), then stopped: $m" } else { $m })
      }
      $first = if ($moved.Count) { @($moved.Values)[0] } else { $body.path }
      return @{ ok = $true; path = $first; moved = $moved; output = $out }
    }
    '^POST /local/games/unfolder$' {
      # Delete a game folder but keep what's in it: its games and folders move up a level, then the
      # empty folder (with its folder.txt and cover) goes to the Recycle Bin.
      $data = Read-Games
      $f = $data.folders | Where-Object { $_.path -eq $body.path } | Select-Object -First 1
      if (-not $f) { Fail 404 'That folder is not in games.json. Click Rescan.' }
      $src = Inside $gamesDir $f.path
      $parentRel = if ($f.folder) { [string]$f.folder } else { '' }
      $parent = if ($parentRel) { Inside $gamesDir $parentRel } else { $gamesDir }
      $kids = @(Get-ChildItem -LiteralPath $src -Directory)
      foreach ($k in $kids) { if (Test-Path -LiteralPath (Join-Path $parent $k.Name)) { Fail 409 "There is already a folder called $($k.Name) a level up, so nothing was moved." } }
      foreach ($k in $kids) { Move-Item -LiteralPath $k.FullName -Destination (Join-Path $parent $k.Name) }
      $data.folders = @($data.folders | Where-Object { $_.path -ne $f.path })
      Move-Paths $data $f.path $parentRel
      Write-Games $data
      To-Recycle $src
      return @{ ok = $true; output = (Update-Games) }
    }
    '^POST /local/games/order$' {
      # The order of the games or folders in one place, as dragged in the panel.
      $data = Read-Games
      $list = if ($body.kind -eq 'folder') { $data.folders } else { $data.games }
      $i = 0
      foreach ($p in @($body.paths)) {
        $x = $list | Where-Object { $_.path -eq $p } | Select-Object -First 1
        if ($x) { Set-Prop $x 'order' $i; $i++ }
      }
      Write-Games $data
      return @{ ok = $true }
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
      if (-not (Find-Git)) { return @{ git = $false; files = @(); ahead = 0 } }
      $r = Git (@('-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '--') + $publishPaths)
      $files = @($r.out -split "`n" | Where-Object { $_.Trim() } | ForEach-Object { $_.TrimEnd().Substring(3).Trim('"') })
      # Commits saved here that aren't on GitHub yet (from a publish that couldn't finish).
      $ahead = 0
      $a = Git @('rev-list', '--count', '@{u}..HEAD')
      if ($a.code -eq 0) { $ahead = [int]($a.out.Trim()) }
      return @{ git = $true; files = $files; ahead = $ahead; running = $pub.running }
    }
    '^POST /local/publish$' {
      if (-not (Find-Git)) { Fail 500 'git was not found.' }
      $msg = ([string]$body.message).Trim()
      if (-not $msg) { $msg = 'Update games and tabs from WineDog Panel' }
      Start-Publish $msg
      return @{ started = $true }
    }
    '^GET /local/publish/status$' {
      $res = $pub.result
      if (-not $pub.running -and $res -and -not $res.ok -and $res.step -eq 'push' -and $res.message -match 'GitHub Desktop is opening' -and -not $res.opened) {
        $res.opened = $true
        try { Start-Process ('x-github-client://openLocalRepo/' + [Uri]::EscapeDataString($root)) } catch { }
      }
      return @{ running = $pub.running; text = $pub.text; result = $res }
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
    if ($pub.running) { continue }  # don't stop in the middle of a publish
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
