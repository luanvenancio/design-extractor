# Removes Design Extractor, from Settings > Apps. The library stays unless the person says otherwise.
$ErrorActionPreference = 'Stop'
$app = $PSScriptRoot
$root = Split-Path $app
$exe = Join-Path $app 'DesignExtractor.exe'
# this script lies beside the program; anywhere else it has nothing to remove
if ((Split-Path $app -Leaf) -ne 'app' -or -not (Test-Path -LiteralPath $exe)) { throw 'Design Extractor is not installed here.' }

Add-Type -AssemblyName System.Windows.Forms
$library = Join-Path $root 'library'
$answer = [Windows.Forms.MessageBox]::Show("Keep your library, so it is there if you install Design Extractor again?`r`n`r`n$library`r`n`r`nYes keeps it. No deletes every page you saved.", 'Remove Design Extractor', 'YesNoCancel', 'Question')
if ($answer -eq 'Cancel') { return }

Get-Process DesignExtractor -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | ForEach-Object {
  $_.CloseMainWindow() | Out-Null
  if (-not $_.WaitForExit(20000)) { $_ | Stop-Process -Force }
}
Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Programs')) 'Design Extractor.lnk') -Force -ErrorAction SilentlyContinue
Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DesignExtractor' -Recurse -Force -ErrorAction SilentlyContinue
# the search models are downloaded again if they are needed
$gone = @($app, (Join-Path $root 'engine'), (Join-Path $root 'profile'), (Join-Path $root 'state'), (Join-Path $library 'models'))
if ($answer -eq 'No') { $gone += $library }
foreach ($folder in $gone) { if (Test-Path -LiteralPath $folder) { Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction Continue } }
