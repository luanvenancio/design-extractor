# Installs Design Extractor for this person, without administrator rights, or updates it:
#
#   irm https://raw.githubusercontent.com/luanvenancio/design-extractor/master/desktop/install.ps1 | iex
#
# The program goes to %LOCALAPPDATA%\DesignExtractor\app. The library, beside it, is never touched.
# For tests: DESIGN_EXTRACTOR_FROM (an address or folder holding the zip), DESIGN_EXTRACTOR_HOME,
# DESIGN_EXTRACTOR_QUIET (no shortcuts, no entry in Settings, not started at the end).

function Install-DesignExtractor {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $from = if ($env:DESIGN_EXTRACTOR_FROM) { $env:DESIGN_EXTRACTOR_FROM.TrimEnd('/', '\') } else { 'https://github.com/luanvenancio/design-extractor/releases/latest/download' }
  $root = if ($env:DESIGN_EXTRACTOR_HOME) { [IO.Path]::GetFullPath($env:DESIGN_EXTRACTOR_HOME) } else { Join-Path $env:LOCALAPPDATA 'DesignExtractor' }
  $given = [bool]$env:DESIGN_EXTRACTOR_HOME
  $quiet = [bool]$env:DESIGN_EXTRACTOR_QUIET
  $app = Join-Path $root 'app'
  $exe = Join-Path $app 'DesignExtractor.exe'
  $work = Join-Path $root 'update'
  $name = 'DesignExtractor-win-x64.zip'
  $started = [Diagnostics.Stopwatch]::StartNew()

  if ([Environment]::OSVersion.Version.Build -lt 17763 -or -not [Environment]::Is64BitOperatingSystem) { throw 'Design Extractor needs 64-bit Windows 10 (version 1809) or later.' }

  Write-Host ''
  Write-Host '  Design Extractor' -ForegroundColor White

  function Get-Part([string]$file, [string]$to, [switch]$show) {
    if ($from -notmatch '^https?://') { Copy-Item -LiteralPath (Join-Path $from $file) -Destination $to; return }
    # curl comes with Windows; Invoke-WebRequest takes several times as long
    $how = if ($show) { '--progress-bar' } else { '--silent' }
    & "$env:SystemRoot\System32\curl.exe" --fail --location --show-error --retry 5 --retry-delay 2 $how --output $to "$from/$file"
    if ($LASTEXITCODE -ne 0) { throw "Could not download $file. Check the connection and run this again." }
  }

  # only ever this folder, which holds nothing but the download
  if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
  New-Item -ItemType Directory -Force $work | Out-Null
  try {
    Write-Host '  Downloading' -ForegroundColor DarkGray
    $zip = Join-Path $work $name
    Get-Part "$name.sha256" "$zip.sha256"
    Get-Part $name $zip -show
    $wanted = (Get-Content -LiteralPath "$zip.sha256" -Raw).Trim()
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $wanted) { throw 'The download is damaged. Run this again.' }

    Write-Host '  Installing' -ForegroundColor DarkGray
    $new = Join-Path $work 'app'
    New-Item -ItemType Directory $new | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xf $zip -C $new
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $new 'DesignExtractor.exe'))) { throw 'The download could not be unpacked.' }

    # the window comes from Microsoft Edge WebView2: part of Windows 11, and of most Windows 10
    $id = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    $has = @("HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id", "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$id") |
      Where-Object { $v = (Get-ItemProperty -Path $_ -Name pv -ErrorAction SilentlyContinue).pv; $v -and $v -ne '0.0.0.0' }
    if (-not $has) {
      Write-Host '  Adding Microsoft Edge WebView2' -ForegroundColor DarkGray
      $setup = Join-Path $work 'webview2.exe'
      Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $setup
      $signed = Get-AuthenticodeSignature -LiteralPath $setup
      if ($signed.Status -ne 'Valid' -or $signed.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw 'The WebView2 installer is not signed by Microsoft.' }
      Start-Process $setup -ArgumentList '/silent', '/install' -Wait
    }

    # an open window is asked to close, and saves what it is doing
    $open = @(Get-Process DesignExtractor -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })
    foreach ($p in $open) { $p.CloseMainWindow() | Out-Null; if (-not $p.WaitForExit(20000)) { throw 'Design Extractor is open and did not close. Close it and run this again.' } }

    # one step each way, so there is a whole program at every moment
    $old = Join-Path $work 'old'
    if (Test-Path -LiteralPath $app) { Move-Item -LiteralPath $app -Destination $old }
    try { Move-Item -LiteralPath $new -Destination $app }
    catch { if (Test-Path -LiteralPath $old) { Move-Item -LiteralPath $old -Destination $app }; throw }

    # Windows checks a new program the first time it runs, and the window draws everything for the first
    # time: done here, out of sight, so the first start is as quick as any other
    Write-Host '  Getting it ready' -ForegroundColor DarkGray
    $env:DESIGN_EXTRACTOR_HOME = $root
    $ready = Start-Process $exe -ArgumentList '--prepare' -PassThru
    if (-not $ready.WaitForExit(30000)) { $ready | Stop-Process -Force }
    if (-not $given) { Remove-Item Env:DESIGN_EXTRACTOR_HOME }

    $version = (Get-Content -LiteralPath (Join-Path $app 'version.txt') -Raw).Trim()
    if (-not $quiet) {
      $shell = New-Object -ComObject WScript.Shell
      $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'Design Extractor.lnk'))
      $link.TargetPath = $exe; $link.WorkingDirectory = $app; $link.Description = 'Your library of web designs'
      $link.Save()
      $entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DesignExtractor'
      New-Item -Path $entry -Force | Out-Null
      $remove = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $app 'uninstall.ps1')`""
      @{ DisplayName = 'Design Extractor'; DisplayVersion = $version; DisplayIcon = $exe; Publisher = 'Luan Venancio'; InstallLocation = $app; UninstallString = $remove }.GetEnumerator() |
        ForEach-Object { New-ItemProperty -Path $entry -Name $_.Key -Value $_.Value -Force | Out-Null }
      New-ItemProperty -Path $entry -Name EstimatedSize -PropertyType DWord -Value 175000 -Force | Out-Null
      foreach ($k in 'NoModify', 'NoRepair') { New-ItemProperty -Path $entry -Name $k -PropertyType DWord -Value 1 -Force | Out-Null }
    }
    Write-Host ("  Ready in {0:n0} s. It is in the Start menu as Design Extractor {1}." -f $started.Elapsed.TotalSeconds, $version) -ForegroundColor White
    Write-Host ''
    if (-not $quiet) { Start-Process $exe }
  }
  finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Install-DesignExtractor
