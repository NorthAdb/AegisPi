param([string] $NodeExe)
$ErrorActionPreference = 'Stop'
if (-not $NodeExe) {
    $NodeExe = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
}
if (-not [IO.File]::Exists($NodeExe)) { throw "Node executable not found: $NodeExe" }
$resolved = [IO.Path]::GetFullPath($NodeExe)
$version = & $resolved -p "process.versions.node + '/' + process.versions.sqlite"
if ($LASTEXITCODE -ne 0 -or $version -cne '22.23.5/3.54.1') {
    throw "Expected Node 22.23.5 with SQLite 3.54.1 at $resolved"
}
$resolved
