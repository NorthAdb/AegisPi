[CmdletBinding()]
param(
    [Parameter(Mandatory)] [ValidateSet('start', 'status', 'stop')] [string] $Action,
    [string] $NodeExe = 'D:\AegisPi\tools\node-v22.23.5\node.exe',
    [string] $DataDir = (Join-Path $env:LOCALAPPDATA 'AegisPi'),
    [ValidateRange(1, 65535)] [int] $Port = 4310,
    [ValidateRange(1, 600)] [int] $TimeoutSec = 45,
    [switch] $OpenBrowser,
    [switch] $Force
)
$ErrorActionPreference = 'Stop'
$directory = [IO.Path]::GetFullPath($DataDir)
$recordFile = Join-Path $directory 'managed-host.json'
if ($Action -eq 'start') { [void] [IO.Directory]::CreateDirectory($directory) }
if (-not [IO.Directory]::Exists($directory)) {
    [pscustomobject] @{ State = 'Stopped' }
    return
}

function Get-ManagedHealth($Record) {
    try {
        $request = [Net.WebRequest]::Create("http://127.0.0.1:$($Record.Port)/api/health")
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 1000
        $response = $request.GetResponse()
        try {
            $reader = [IO.StreamReader]::new($response.GetResponseStream())
            try { $result = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        } finally { $response.Dispose() }
        $owner = Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort $Record.Port -ErrorAction SilentlyContinue |
            Where-Object OwningProcess -eq $Record.Pid
        if ($owner) { return $result.health }
    } catch { return $null }
}

function Request-ManagedStop($Record, [Diagnostics.Stopwatch] $Clock) {
    if ($PSVersionTable.PSEdition -eq 'Desktop') { Add-Type -AssemblyName System.Security }
    $encrypted = [IO.File]::ReadAllBytes((Join-Path $directory 'console-token.dpapi'))
    $secret = [Security.Cryptography.ProtectedData]::Unprotect($encrypted, $null, 'CurrentUser')
    $key = [Text.Encoding]::ASCII.GetBytes([BitConverter]::ToString($secret).Replace('-', '').ToLowerInvariant())
    [Array]::Clear($secret, 0, $secret.Length)
    $mac = [Security.Cryptography.HMACSHA256]::new($key)
    try {
        $hash = $mac.ComputeHash([Text.Encoding]::ASCII.GetBytes($Record.Id))
        $proof = [Text.Encoding]::ASCII.GetBytes([BitConverter]::ToString($hash).Replace('-', '').ToLowerInvariant() + [char]10)
    } finally {
        $mac.Dispose()
        [Array]::Clear($key, 0, $key.Length)
    }
    $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', "aegispi-manage-$($Record.Id)", 'InOut', 'Asynchronous')
    try {
        $pipe.Connect([Math]::Max(1, $TimeoutSec * 1000 - [int] $Clock.ElapsedMilliseconds))
        $pipe.Write($proof, 0, $proof.Length)
        $pipe.Flush()
        $reader = [IO.StreamReader]::new($pipe)
        try {
            $response = $reader.ReadLineAsync()
            return $response.Wait([Math]::Max(1, $TimeoutSec * 1000 - [int] $Clock.ElapsedMilliseconds)) -and $response.Result -eq 'stopped'
        } finally { $reader.Dispose() }
    } finally {
        $pipe.Dispose()
        [Array]::Clear($proof, 0, $proof.Length)
    }
}

$lock = [IO.File]::Open((Join-Path $directory 'managed-host.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $record = $null
    $process = $null
    if ([IO.File]::Exists($recordFile)) {
        $record = [IO.File]::ReadAllText($recordFile) | ConvertFrom-Json
        if ($record.Id -cnotmatch '^[a-f0-9]{32}$' -or $record.Port -lt 1 -or $record.Port -gt 65535) {
            throw 'Invalid managed host record.'
        }
        $process = Get-Process -Id $record.Pid -ErrorAction SilentlyContinue
        if (-not $process -or $process.StartTime.ToUniversalTime().Ticks.ToString() -ne $record.Started) {
            [IO.File]::Delete($recordFile)
            $process = $null
        }
    }

    if ($Action -eq 'start') {
        if ($process) { throw "AegisPi is already managed (PID $($process.Id))." }
        $id = [Guid]::NewGuid().ToString('N')
        $launch = @{ NodeExe = $NodeExe; DataDir = $directory; Port = $Port; BackgroundManagementId = $id; OpenBrowser = $OpenBrowser }
        $process = & (Join-Path $PSScriptRoot 'start-local.ps1') @launch
        $record = [pscustomobject] @{
            Id = $id; Pid = $process.Id; Port = $Port; Started = $process.StartTime.ToUniversalTime().Ticks.ToString()
        }
        [IO.File]::WriteAllText($recordFile, ($record | ConvertTo-Json -Compress))
        $clock = [Diagnostics.Stopwatch]::StartNew()
        do {
            if ($process.HasExited) {
                [IO.File]::Delete($recordFile)
                throw "AegisPi exited during startup (code $($process.ExitCode))."
            }
            $health = Get-ManagedHealth $record
            if ($health) { break }
            Start-Sleep -Milliseconds 200
        } while ($clock.Elapsed.TotalSeconds -lt $TimeoutSec)
        if (-not $health) { throw 'Timed out waiting for the managed host health check. Use -Action status or stop.' }
    } elseif (-not $process) {
        [pscustomobject] @{ State = 'Stopped' }
        return
    } elseif ($Action -eq 'stop') {
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $confirmed = $false
        try { $confirmed = Request-ManagedStop $record $clock } catch [TimeoutException] { }
        if (-not $process.WaitForExit([Math]::Max(1, $TimeoutSec * 1000 - [int] $clock.ElapsedMilliseconds))) {
            if (-not $Force) { throw 'Graceful shutdown timed out. Retry stop with -Force to terminate the managed host.' }
            $process.Kill()
            $process.WaitForExit()
            [IO.File]::Delete($recordFile)
            throw 'Graceful shutdown timed out and the host was terminated. WAL checkpoint is unconfirmed.'
        }
        [IO.File]::Delete($recordFile)
        if (-not $confirmed) { throw 'The host exited without confirming graceful shutdown.' }
        foreach ($name in @('aegis-gov.sqlite-wal', 'pi-durable.sqlite-wal')) {
            $wal = [IO.FileInfo]::new((Join-Path $directory $name))
            if ($wal.Exists -and $wal.Length -gt 0) { throw 'The stopped host left an uncheckpointed WAL.' }
        }
        [pscustomobject] @{ State = 'Stopped'; Pid = $record.Pid; Checkpointed = $true }
        return
    } else {
        $health = Get-ManagedHealth $record
    }
    [pscustomobject] @{ State = 'Running'; Pid = $record.Pid; Address = "http://127.0.0.1:$($record.Port)/"; Health = $health }
} finally {
    $lock.Dispose()
}
