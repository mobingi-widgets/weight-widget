$ErrorActionPreference = 'Stop'
$workspace = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $workspace 'homework-helper/node_modules/electron/dist/electron.exe'
if (-not (Test-Path -LiteralPath $electron)) { throw 'Development Electron is missing.' }
Start-Process -FilePath $electron -ArgumentList @('"' + $PSScriptRoot + '"') -WorkingDirectory $PSScriptRoot -PassThru
