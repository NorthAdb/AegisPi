[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('start', 'status', 'stop', 'open', 'desktop', 'copy-token', 'backup', 'install-autostart', 'autostart-status', 'uninstall-autostart')]
    [string] $Action,
    [string] $NodeExe = $env:AEGISPI_NODE_EXE,
    [string] $DataDir = (Join-Path $env:LOCALAPPDATA 'AegisPi'),
    [ValidateRange(1, 65535)] [int] $Port = 4310,
    [ValidateRange(1, 600)] [int] $TimeoutSec = 60,
    [string] $BackupDir = (Join-Path $env:LOCALAPPDATA 'AegisPi-backups'),
    [switch] $RestartAfterBackup,
    [ValidatePattern('^[A-Za-z0-9._-]{1,64}$')] [string] $AutostartName = 'AegisPi-LocalHost',
    [string] $StartupDir = ([Environment]::GetFolderPath('Startup')),
    [switch] $OpenBrowser,
    [switch] $Force
)
$ErrorActionPreference = 'Stop'
$script:portUnavailable = $false
# Existing hidden .lnk launchers have no stderr surface. Never display exception text.
trap {
    if ($Action -eq 'desktop') {
        $message = "无法打开 AegisPi（本机端口 $Port）。请检查实例目录、安装版本和浏览器，再双击重试。"
        if ($script:portUnavailable -or $_.Exception.Message.StartsWith("Port $Port is already listening (PID ")) {
            $message = "本机端口 $Port 被占用或无法绑定。请稍后再双击，或为同一实例在空目录中用可用端口重新创建快捷方式。不要在陌生页面输入口令。"
        }
        try {
            [void](New-Object -ComObject WScript.Shell).Popup($message, 30, "AegisPi - $Port", 0x10010)
        } catch { }
        exit 1
    }
    break
}
$directory = [IO.Path]::GetFullPath($DataDir)
$repo = Split-Path -Parent $PSScriptRoot
$recordFile = Join-Path $directory 'managed-host.json'
if ($Action -in @('start', 'open', 'desktop', 'backup', 'install-autostart')) {
    $NodeExe = & (Join-Path $PSScriptRoot 'resolve-node.ps1') $NodeExe
}

function Get-AutostartShortcutPath() {
    if (-not $StartupDir) { throw 'Startup directory path is unavailable.' }
    return Join-Path ([IO.Path]::GetFullPath($StartupDir)) ($AutostartName + '.lnk')
}

if ($Action -in @('install-autostart', 'autostart-status', 'uninstall-autostart')) {
    $shortcutPath = Get-AutostartShortcutPath
    if ($Action -eq 'autostart-status') {
        if (-not [IO.File]::Exists($shortcutPath)) {
            [pscustomobject] @{ Installed = $false; Shortcut = $shortcutPath }
            return
        }
        $shell = New-Object -ComObject WScript.Shell
        try {
            $link = $shell.CreateShortcut($shortcutPath)
            [pscustomobject] @{
                Installed = $true
                Shortcut = $shortcutPath
                Target = $link.TargetPath
                Arguments = $link.Arguments
            }
        } finally {
            [void] [Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
        }
        return
    }
    if ($Action -eq 'uninstall-autostart') {
        $removed = $false
        if ([IO.File]::Exists($shortcutPath)) {
            [IO.File]::Delete($shortcutPath)
            $removed = $true
        }
        [pscustomobject] @{ Installed = $false; Removed = $removed; Shortcut = $shortcutPath }
        return
    }
    [void] [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($shortcutPath))
    $sysRoot = if ($env:SystemRoot) { $env:SystemRoot } else { 'C:\Windows' }
    $psExe = Join-Path $sysRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    if (-not [IO.File]::Exists($psExe)) { $psExe = 'powershell.exe' }
    $manageScript = Join-Path $PSScriptRoot 'manage-local.ps1'
    $argsList = @(
        '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass',
        '-File', ('"' + $manageScript + '"'),
        '-Action', 'start',
        '-NodeExe', ('"' + [IO.Path]::GetFullPath($NodeExe) + '"'),
        '-DataDir', ('"' + $directory + '"'),
        '-Port', [string]$Port
    )
    $shell = New-Object -ComObject WScript.Shell
    try {
        $link = $shell.CreateShortcut($shortcutPath)
        $link.TargetPath = $psExe
        $link.Arguments = ($argsList -join ' ')
        $link.WorkingDirectory = $repo
        $link.WindowStyle = 7
        $link.Description = 'AegisPi v2 Local Background Host'
        $link.Save()
    } finally {
        [void] [Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    }
    [pscustomobject] @{
        Installed = $true
        Shortcut = $shortcutPath
        DataDir = $directory
        Port = $Port
    }
    return
}

if ($Action -eq 'desktop') {
    if (-not $PSBoundParameters.ContainsKey('DataDir') -or -not [IO.Directory]::Exists($directory)) { throw 'Explicit initialized directory required.' }
    $installation = & $NodeExe (Join-Path $repo 'src/index.ts') --data-dir $directory --check-installation
    if ($LASTEXITCODE -ne 0 -or $installation -ne 'current') { throw 'Desktop requires a matching installation.' }
} elseif ($Action -in @('start', 'open')) {
    & $NodeExe (Join-Path $PSScriptRoot '../src/index.ts') --data-dir $directory --initialize-only | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot initialize or verify the installation.' }
} elseif ([IO.Directory]::Exists($directory)) {
    if ($Action -ne 'backup') { $NodeExe = & (Join-Path $PSScriptRoot 'resolve-node.ps1') $NodeExe }
    $installation = & $NodeExe (Join-Path $repo 'src/index.ts') --data-dir $directory --check-installation
    if ($LASTEXITCODE -ne 0) { throw 'Cannot verify the installation.' }
    if ($installation -eq 'empty') {
        if ($Action -eq 'backup') { throw 'Empty installation.' }
        [pscustomobject] @{ State = 'Stopped' }
        return
    }
}
if ($Action -eq 'copy-token') {
    if ($PSVersionTable.PSEdition -eq 'Desktop') { Add-Type -AssemblyName System.Security }
    $encrypted = [IO.File]::ReadAllBytes((Join-Path $directory 'console-token.dpapi'))
    $secret = [Security.Cryptography.ProtectedData]::Unprotect($encrypted, $null, 'CurrentUser')
    try {
        if ($secret.Length -ne 32) { throw 'Invalid protected console token.' }
        Set-Clipboard -Value ([BitConverter]::ToString($secret).Replace('-', '').ToLowerInvariant())
    } finally {
        [Array]::Clear($secret, 0, $secret.Length)
    }
    Write-Host 'Console token copied to the clipboard.'
    return
}

if (-not [IO.Directory]::Exists($directory)) {
    if ($Action -eq 'backup') { throw "Data directory does not exist: $directory" }
    [pscustomobject] @{ State = 'Stopped' }
    return
}

$script:HealthFailure = 'waiting for listener'
function Get-ManagedHealth($Record) {
    try {
        # Avoid a one-second refused connection wait on each cold-start poll.
        $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
        if ($listeners.Port -notcontains $Record.Port) { return $null }
        $owner = Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -LocalPort $Record.Port -ErrorAction SilentlyContinue |
            Where-Object OwningProcess -eq $Record.Pid
        if (-not $owner) {
            $script:HealthFailure = 'listener PID did not match the managed process'
            return $null
        }
        $request = [Net.WebRequest]::Create("http://127.0.0.1:$($Record.Port)/api/health")
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 1000
        $response = $request.GetResponse()
        try {
            $reader = [IO.StreamReader]::new($response.GetResponseStream())
            try { $result = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        } finally { $response.Dispose() }
        $command = (Get-CimInstance Win32_Process -Filter "ProcessId=$($Record.Pid)").CommandLine
        $quotedDir = $directory -replace '(\\+)$', '$1$1'
        $expected = '"--data-dir" "' + $quotedDir + '" "--port" "' + $Record.Port + '"'
        if ($command.Contains($expected) -and $command.TrimEnd().EndsWith('"--windows-management-id" "' + $Record.Id + '"')) {
            return $result.health
        }
        $script:HealthFailure = 'managed directory or instance did not match'
    } catch {
        $script:HealthFailure = $_.Exception.GetBaseException().GetType().Name
        return $null
    }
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

function Start-ManagedInstance([int] $LaunchPort) {
    $id = [Guid]::NewGuid().ToString('N')
    $startupErrorFile = Join-Path $directory 'managed-host-startup-error.txt'
    if ([IO.File]::Exists($startupErrorFile)) { [IO.File]::Delete($startupErrorFile) }
    $launch = @{ NodeExe = $NodeExe; DataDir = $directory; Port = $LaunchPort; BackgroundManagementId = $id }
    $started = & (Join-Path $PSScriptRoot 'start-local.ps1') @launch
    $rec = [pscustomobject] @{
        Id = $id; Pid = $started.Id; Port = $LaunchPort; Started = $started.StartTime.ToUniversalTime().Ticks.ToString()
    }
    [IO.File]::WriteAllText($recordFile, ($rec | ConvertTo-Json -Compress))
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $health = $null
    do {
        if ($started.HasExited) {
            [IO.File]::Delete($recordFile)
            $detail = ''
            try {
                if ([IO.File]::Exists($startupErrorFile)) {
                    $text = [IO.File]::ReadAllText($startupErrorFile).Trim()
                    [IO.File]::Delete($startupErrorFile)
                    if ($text -match '^listen (EADDRINUSE|EACCES)\b') { $script:portUnavailable = $true }
                    if ($text) { $detail = " Reason: $text" }
                }
            } catch { }
            throw "AegisPi exited during startup (code $($started.ExitCode)).$detail"
        }
        $health = Get-ManagedHealth $rec
        if ($health) { break }
        Start-Sleep -Milliseconds 200
    } while ($clock.Elapsed.TotalSeconds -lt $TimeoutSec)
    if (-not $health) {
        throw "Managed host health check timed out after $TimeoutSec seconds (PID $($rec.Pid), port $LaunchPort). Last check: $script:HealthFailure. Use -Action status or stop."
    }
    return [pscustomobject] @{ Record = $rec; Health = $health }
}

function Stop-ManagedInstance($Record, $Process, [bool] $AllowForce) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $confirmed = $false
    try { $confirmed = Request-ManagedStop $Record $clock } catch [TimeoutException] { }
    if (-not $Process.WaitForExit([Math]::Max(1, $TimeoutSec * 1000 - [int] $clock.ElapsedMilliseconds))) {
        if (-not $AllowForce) { throw 'Graceful shutdown timed out. Retry stop with -Force to terminate the managed host.' }
        $Process.Kill()
        $Process.WaitForExit()
        [IO.File]::Delete($recordFile)
        throw 'Graceful shutdown timed out and the host was terminated. WAL checkpoint is unconfirmed.'
    }
    [IO.File]::Delete($recordFile)
    if (-not $confirmed) { throw 'The host exited without confirming graceful shutdown.' }
    foreach ($name in @('aegis-gov.sqlite-wal', 'pi-durable.sqlite-wal')) {
        $wal = [IO.FileInfo]::new((Join-Path $directory $name))
        if ($wal.Exists -and $wal.Length -gt 0) { throw 'The stopped host left an uncheckpointed WAL.' }
    }
}

$lock = [IO.File]::Open((Join-Path $directory 'managed-host.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $record = $null
    $process = $null
    if ([IO.File]::Exists($recordFile)) {
        $record = [IO.File]::ReadAllText($recordFile) | ConvertFrom-Json
        if ($record.Pid -notmatch '^[1-9][0-9]*$' -or $record.Port -notmatch '^[1-9][0-9]*$' -or $record.Id -cnotmatch '^[a-f0-9]{32}$' -or $record.Port -lt 1 -or $record.Port -gt 65535) {
            throw 'Invalid managed host record.'
        }
        $process = Get-Process -Id $record.Pid -ErrorAction SilentlyContinue
        if (-not $process -or $process.StartTime.ToUniversalTime().Ticks.ToString() -ne $record.Started) {
            [IO.File]::Delete($recordFile)
            $process = $null
        }
    }

    if ($Action -in @('start', 'open', 'desktop')) {
        if ($process) {
            if ($Action -eq 'start') { throw "AegisPi is already managed (PID $($process.Id))." }
            if ($PSBoundParameters.ContainsKey('Port') -and $Port -ne $record.Port) { throw 'Managed port differs from requested port.' }
            $health = Get-ManagedHealth $record
        } else {
            $started = Start-ManagedInstance $Port
            $record = $started.Record
            $health = $started.Health
        }
        if ($Action -eq 'desktop') {
            if ($health -ne 'READY') { throw 'Console not ready.' }
            if ($PSVersionTable.PSEdition -eq 'Desktop') { Add-Type -AssemblyName System.Security }
            $encrypted = [IO.File]::ReadAllBytes((Join-Path $directory 'console-token.dpapi'))
            $secret = [Security.Cryptography.ProtectedData]::Unprotect($encrypted, $null, 'CurrentUser')
            try {
                if ($secret.Length -ne 32) { throw 'Invalid protected console token.' }
                [BitConverter]::ToString($secret).Replace('-', '').ToLowerInvariant() | & $NodeExe (Join-Path $PSScriptRoot 'open-desktop.ts') $directory $record.Port
                if ($LASTEXITCODE -ne 0) { throw 'Desktop launch failed. Use manual login.' }
            } finally { [Array]::Clear($secret, 0, $secret.Length) }
        } elseif ($Action -eq 'open' -or $OpenBrowser) {
            if ($health -ne 'READY') { throw 'Console not ready. Check managed status before opening.' }
            $url = "http://127.0.0.1:$($record.Port)/"
            if ([Environment]::UserInteractive) {
                try { Start-Process $url } catch { Write-Warning "Open manually: $url" }
            }
        }
    } elseif ($Action -eq 'backup') {
        $wasRunning = [bool]$process
        $previousPort = if ($record) { [int]$record.Port } else { $Port }
        if ($process) {
            Stop-ManagedInstance $record $process $false
            $process = $null
        }
        $backupRoot = [IO.Path]::GetFullPath($BackupDir)
        [void] [IO.Directory]::CreateDirectory($backupRoot)
        $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')
        $snapshotDir = Join-Path $backupRoot ("snap-$stamp")
        $suffix = 1
        while ([IO.Directory]::Exists($snapshotDir)) {
            $snapshotDir = Join-Path $backupRoot ("snap-$stamp-$suffix")
            $suffix++
        }
        Push-Location -LiteralPath $repo
        try {
            $backupOut = & $NodeExe (Join-Path $repo 'src/index.ts') --data-dir $directory --paired-backup $snapshotDir
            if ($LASTEXITCODE -ne 0) { throw "Paired backup failed (code $LASTEXITCODE): $($backupOut -join ' ')" }
            $verifyOut = & $NodeExe (Join-Path $repo 'src/index.ts') --verify-paired-backup $snapshotDir
            if ($LASTEXITCODE -ne 0) { throw "Paired backup verification failed (code $LASTEXITCODE): $($verifyOut -join ' ')" }
        } finally {
            Pop-Location
        }
        # A name cannot prove ownership. Never prune sibling snapshots.
        $hostState = 'Stopped'
        if ($wasRunning -and $RestartAfterBackup) {
            $restarted = Start-ManagedInstance $previousPort
            $hostState = "Running (PID $($restarted.Record.Pid))"
        }
        [pscustomobject] @{
            Action = 'backup'
            Snapshot = $snapshotDir
            Verified = $true
            HostState = $hostState
        }
        return
    } elseif (-not $process) {
        [pscustomobject] @{ State = 'Stopped' }
        return
    } elseif ($Action -eq 'stop') {
        Stop-ManagedInstance $record $process ([bool]$Force)
        [pscustomobject] @{ State = 'Stopped'; Pid = $record.Pid; Checkpointed = $true }
        return
    } else {
        $health = Get-ManagedHealth $record
    }
    [pscustomobject] @{ State = 'Running'; Pid = $record.Pid; Address = "http://127.0.0.1:$($record.Port)/"; Health = $health }
} finally {
    $lock.Dispose()
}
