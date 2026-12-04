$ErrorActionPreference = 'Continue'
$files = Get-ChildItem -Recurse -Filter *.js -File
foreach ($f in $files) {
    Write-Host "Checking $($f.FullName)"
    node --check $f.FullName
}
