# The hosted Windows job owns a disposable machine. Never run account setup in a local regression.
param([Parameter(Mandatory)][ValidateRange(1,65535)][int]$Port)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:AEGIS_CI_WINDOWS_ACCOUNT -ne '1') {
    [Console]::Error.WriteLine('This check requires the disposable GitHub-hosted Windows job.')
    exit 1
}

# Never forward an exception message, command line or the child's output to CI.
$step = 'input'
trap {
    $reason = $_.Exception.GetBaseException()
    $code = if ($reason -is [ComponentModel.Win32Exception]) { $reason.NativeErrorCode } else { $reason.HResult }
    [Console]::Error.WriteLine("account-check $step $($reason.GetType().Name) $code")
    exit 1
}

# The peer receives only its expected SID, a loopback port and the synthetic host's protected bytes.
# Verify DPAPI works for the peer itself before checking the owner boundary.
$check = {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $stage = 31
    trap { exit $stage }
    Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1"
    Add-Type -AssemblyName System.Security
    Add-Type -AssemblyName System.Net.Http
    $stage = 32
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    if ($identity.User.Value -ne [Console]::ReadLine()) { exit 21 }
    if ([Security.Principal.WindowsPrincipal]::new($identity).IsInRole(
            [Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 22 }
    $port = [int][Console]::ReadLine()
    $protected = [Convert]::FromBase64String([Console]::ReadLine())
    $stage = 33
    $sample = [Security.Cryptography.ProtectedData]::Protect([byte[]](3,7), $null, 'CurrentUser')
    $own = [Security.Cryptography.ProtectedData]::Unprotect($sample, $null, 'CurrentUser')
    if (($own -join ',') -ne '3,7') { exit 23 }
    $stage = 34
    try {
        [void][Security.Cryptography.ProtectedData]::Unprotect($protected, $null, 'CurrentUser')
        exit 24
    } catch [Security.Cryptography.CryptographicException] { }
    $stage = 35
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $handler.AllowAutoRedirect = $false
    $client = [Net.Http.HttpClient]::new($handler)
    $response = $client.GetAsync("http://127.0.0.1:$port/api/auth/me").GetAwaiter().GetResult()
    if ([int]$response.StatusCode -ne 401 -or $response.Headers.Contains('Set-Cookie')) { exit 25 }
    [Console]::WriteLine('denied')
}

$bytes = [IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($bytes)
if ($bytes.Length -lt 32 -or $bytes.Length -gt 4096) { throw 'Expected one protected test value.' }
$password = [Security.SecureString]::new()
$account = $null
$process = $null
try {
    $step = 'modules'
    Import-Module "$PSHOME\Modules\Microsoft.PowerShell.LocalAccounts"
    $step = 'create'
    foreach ($letter in ('Q!5a' + [guid]::NewGuid().ToString('N')).ToCharArray()) { $password.AppendChar($letter) }
    $password.MakeReadOnly()
    $name = 'agp' + [guid]::NewGuid().ToString('N').Substring(0,12)
    $account = New-LocalUser -Name $name -Password $password -AccountExpires ([DateTime]::Now.AddHours(1))
    $step = 'launch'
    $start = [Diagnostics.ProcessStartInfo]::new((Join-Path $PSHOME 'powershell.exe'))
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WindowStyle = 'Hidden'
    $start.WorkingDirectory = $env:SystemRoot
    $start.UserName = $name
    $start.Domain = $env:COMPUTERNAME
    $start.Password = $password
    $start.LoadUserProfile = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.Arguments = '-NoProfile -NonInteractive -EncodedCommand ' +
        [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($check.ToString()))
    $process = [Diagnostics.Process]::Start($start)
    $step = 'pipe'
    $process.StandardInput.WriteLine($account.SID.Value)
    $process.StandardInput.WriteLine($Port)
    $process.StandardInput.WriteLine([Convert]::ToBase64String($bytes.ToArray()))
    $process.StandardInput.Close()
    if (!$process.WaitForExit(45000)) { $process.Kill(); exit 26 }
    if ($process.ExitCode -ne 0) { exit $process.ExitCode }
    if ($process.StandardOutput.ReadToEnd().Trim() -ne 'denied') { exit 27 }
} finally {
    if ($process) { $process.Dispose() }
    $password.Dispose()
    $bytes.Dispose()
    if ($account) {
        $previous = $step
        $step = 'cleanup'
        Remove-LocalUser -SID $account.SID
        $step = $previous
    }
}
[Console]::WriteLine('peer-verified')
