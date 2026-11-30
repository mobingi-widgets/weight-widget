$ErrorActionPreference = 'Stop'
$electron = Join-Path $PSScriptRoot 'node_modules/electron/dist/electron.exe'
if (-not (Test-Path -LiteralPath $electron)) { throw 'Development Electron is missing.' }
Start-Process -FilePath $electron -ArgumentList @('"' + $PSScriptRoot + '"') -WorkingDirectory $PSScriptRoot -PassThru
