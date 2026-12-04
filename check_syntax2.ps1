$ErrorActionPreference = 'Continue'
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Get-ChildItem -Path $projectRoot -Recurse -Filter *.js -File | Where-Object { $_.FullName -notmatch 'node_modules' } | ForEach-Object {
    Write-Host "Checking $($_.FullName)"
    node --check $($_.FullName)
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Syntax error in $($_.FullName)"
    }
}
