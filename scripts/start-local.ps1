[CmdletBinding()]
param(
    [string] $NodeExe = 'D:\AegisPi\tools\node-v22.23.5\node.exe',
    [string] $DataDir = (Join-Path $env:LOCALAPPDATA 'AegisPi'),
    [ValidateRange(1, 65535)] [int] $Port = 4310,
    [switch] $OpenBrowser,
    [ValidatePattern('^[a-f0-9]{32}$')] [string] $BackgroundManagementId,
    [switch] $RotateConsoleToken,
    [switch] $CopyConsoleToken
)
$ErrorActionPreference = 'Stop'
$listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
if ($listeners.Port -contains $Port) {
    $owners = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique)
    if ($owners.Count -gt 0) { throw "Port $Port is already listening (PID $($owners -join ', '))." }
}
if (-not (Test-Path -LiteralPath $NodeExe -PathType Leaf)) { throw "Node executable not found: $NodeExe" }

$directory = [IO.Path]::GetFullPath($DataDir)
[void] [IO.Directory]::CreateDirectory($directory)
$tokenFile = Join-Path $directory 'console-token.dpapi'
if ($PSVersionTable.PSEdition -eq 'Desktop') { Add-Type -AssemblyName System.Security }
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$firstLaunch = -not [IO.File]::Exists($tokenFile)
if ($firstLaunch -or $RotateConsoleToken) {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    $temporary = Join-Path $directory ([Guid]::NewGuid().ToString() + '.tmp')
    $previousTokenFile = $temporary + '.previous'
    try {
        [IO.File]::WriteAllBytes($temporary, [Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope))
        if ($RotateConsoleToken -and [IO.File]::Exists($tokenFile)) {
            [IO.File]::Replace($temporary, $tokenFile, $previousTokenFile)
        } else {
            try { [IO.File]::Move($temporary, $tokenFile) }
            catch [IO.IOException] { if (-not [IO.File]::Exists($tokenFile)) { throw } }
        }
    } finally {
        [IO.File]::Delete($temporary)
        [IO.File]::Delete($previousTokenFile)
        [Array]::Clear($bytes, 0, $bytes.Length)
    }
}
$secret = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($tokenFile), $null, $scope)
if ($secret.Length -ne 32) { throw 'Invalid protected console token.' }
$previous = [Environment]::GetEnvironmentVariable('AEGISPI_CONSOLE_TOKEN', 'Process')
try {
    $uri = "http://127.0.0.1:$Port/"
    Write-Host "AegisPi console: $uri"
    $repo = Split-Path -Parent $PSScriptRoot
    $nodeArgs = @((Join-Path $repo 'src/index.ts'), '--stage', '3', '--data-dir', $directory, '--port', [string]$Port)
    if ($OpenBrowser) { $nodeArgs += '--open-browser' }
    if ($BackgroundManagementId) {
        $nodeArgs += @('--windows-management-id', $BackgroundManagementId)
    }
    Push-Location -LiteralPath $repo
    try {
        $env:AEGISPI_CONSOLE_TOKEN = [BitConverter]::ToString($secret).Replace('-', '').ToLowerInvariant()
        [Array]::Clear($secret, 0, $secret.Length)
        if ($CopyConsoleToken) {
            Set-Clipboard -Value $env:AEGISPI_CONSOLE_TOKEN
            Write-Host 'Console token copied to the clipboard.'
        } elseif ($firstLaunch -or $RotateConsoleToken) {
            Write-Host 'Use -CopyConsoleToken to copy the protected console token when signing in.'
        }
        if ($BackgroundManagementId) {
            $arguments = $nodeArgs | ForEach-Object { '"' + ($_ -replace '(\\+)$', '$1$1') + '"' }
            Start-Process -FilePath $NodeExe -ArgumentList $arguments -WorkingDirectory $repo -WindowStyle Hidden -PassThru
            $nodeExit = 0
        } else {
            & $NodeExe @nodeArgs
            $nodeExit = $LASTEXITCODE
        }
    } finally { Pop-Location }
} finally {
    [Environment]::SetEnvironmentVariable('AEGISPI_CONSOLE_TOKEN', $previous, 'Process')
    [Array]::Clear($secret, 0, $secret.Length)
}
exit $nodeExit
