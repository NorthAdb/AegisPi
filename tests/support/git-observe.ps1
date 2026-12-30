param([string]$NodeExe,[string]$Observer,[string]$Fixture)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') { throw 'Hosted synthetic runner only' }
$name = 'AegisReview-' + [guid]::NewGuid().ToString('N')
$providers = Join-Path $env:RUNNER_TEMP "$name.txt"
$etl = Join-Path $env:RUNNER_TEMP "$name.etl"
$logman = "$env:SystemRoot\System32\logman.exe"
# Transient ETW session. Do not publish raw events, paths or command lines.
try {
    @('Microsoft-Windows-Kernel-Process 0x10 5','Microsoft-Windows-Kernel-File 0x1e80 5',
      'Microsoft-Windows-Kernel-Network 0x30 5') | Set-Content -Encoding ascii -LiteralPath $providers
    & $logman create trace $name -ets -o $etl -bs 128 -nb 64 256 -pf $providers | Out-Null
    try {
        $control = [int](& $NodeExe $Observer --observe $Fixture)
        Start-Sleep -Milliseconds 250 # Include asynchronous OS console teardown.
    } finally {
        & $logman stop $name -ets | Out-Null
    }

    $starts = @{}
    $ends = @{}
    $network = @{}
    $opened = [Collections.Generic.List[string]]::new()
    $canary = $false
    $reader = $git = $consoleHost = 0
    Get-WinEvent -Oldest -Path $etl | ForEach-Object {
        $event = $_
        switch ($event.ProviderName) {
            'Microsoft-Windows-Kernel-Process' {
                $data = @{}
                foreach ($field in ([xml]$event.ToXml()).Event.EventData.Data) { $data[$field.Name] = $field.InnerText }
                $id = [int]$data.ProcessID
                if ($event.Id -eq 1) {
                    $parent = [int]$data.ParentProcessID
                    if ($parent -eq $control -and $data.ImageName -like '*\reader.exe') { $reader = $id }
                    if ($reader -and $parent -eq $reader -and $data.ImageName -match '\\Git\\(mingw64|ucrt64)\\bin\\git\.exe$') { $git = $id }
                    if ($reader -and $parent -eq $reader -and $data.ImageName -match '^\\Device\\HarddiskVolume\d+\\Windows\\System32\\conhost\.exe$') {
                        if ($consoleHost) { throw 'Duplicate system console host' }
                        $consoleHost = $id
                    }
                    $starts[$parent] += 1
                }
                if ($event.Id -eq 2) { $ends[$id] = $true }
            }
            'Microsoft-Windows-Kernel-Network' {
                $network[[int]$event.Properties[0].Value] += 1
            }
            'Microsoft-Windows-Kernel-File' {
                if ($event.ProcessId -eq $control -and $event.Id -eq 12 -and $event.Properties[-1].Value -like '*\group-0\0.txt') { $canary = $true }
                if ($git -and $event.ProcessId -eq $git) {
                    if ($event.Id -eq 12) {
                        $path = [string]$event.Properties[-1].Value
                        $opened.Add($path)
                        if (($event.Properties[3].Value -shr 24) -ne 1) { throw 'Unexpected Git file disposition' }
                    }
                    if ($event.Id -in 18,19,26,27,28,29,30) { throw 'Git file mutation' }
                }
            }
        }
    }
    Write-Host "ETW control file=$canary network=$($network[$control]) supervisor=$([bool]$reader) git=$([bool]$git) opens=$($opened.Count)"
    if (!$canary -or !$network[$control] -or !$reader -or !$git -or !$ends[$git] -or !$ends[$reader]) { throw 'Missing ETW control or lifetime' }
    Write-Host "Observed supervisor children=$([int]$starts[$reader]) system console=$([bool]$consoleHost) Git children=$([int]$starts[$git]) network=$([int]$network[$reader])/$([int]$network[$git])"
    $prefix = '^\\Device\\HarddiskVolume\d+\\'
    $scratch = $prefix + 'Users\\runneradmin\\AppData\\Local\\aegis-review-[a-zA-Z0-9]{6}'
    $pack = $scratch + '\\objects\\pack\\pack-[a-f0-9]{40}\.'
    $sawPacks = ($opened -match ($pack+'pack$')) -and ($opened -match ($pack+'idx$'))
    $outside = 0
    foreach ($item in ($opened | Sort-Object -Unique)) {
        if ($item -match ($scratch+'(\\.*)?$') -or $item -match '^\\Device\\(Null|ConDrv)(\\.*)?$') { continue }
        if ($item -match ($prefix+'(Windows\\(System32|WinSxS)\\|Program Files\\Git\\(mingw64|ucrt64)\\(bin|libexec)\\)[^:]*\.(dll|exe|mui|nls)$')) { continue }
        $outside++
        # Report only fixed OS/program path suffixes, never the fixture or user profile.
        if ($item -match ($prefix+'(?<suffix>(Windows|Program Files\\Git)\\[a-zA-Z0-9_. \\-]{1,140})$')) {
            Write-Host "Rejected system access $($Matches.suffix)"
        } elseif ($item -match '^\\Device\\([a-zA-Z]+)') {
            $device = $Matches[1]
            $kind = if ($item -match '\\aegis-review-[a-zA-Z0-9]{6}') { 'scratch' }
                elseif ($item -match '\\Users\\') { 'user' }
                elseif ($item -match '\\ProgramData\\') { 'machine' }
                elseif ($item -match '\\Windows\\') { 'OS' } else { 'unknown' }
            Write-Host "Rejected device class $device ($kind)"
        }
    }
    if (!$sawPacks) { throw 'Missing pack reads' }
    if ($starts[$reader] -ne (1 + [int][bool]$consoleHost) -or $starts[$git] -or $network[$reader] -or $network[$git] -or
        ($consoleHost -and ($starts[$consoleHost] -or $network[$consoleHost] -or !$ends[$consoleHost]))) {
        throw 'Unexpected subprocess, orphan or network'
    }
    if ($outside) { throw 'Git opened a path outside the private copy and system binaries' }
    Write-Host 'PASS independent Windows Git trace, one bounded Git, no network or external data'
} finally {
    if (Test-Path -LiteralPath $providers) { Remove-Item -LiteralPath $providers }
    if (Test-Path -LiteralPath $etl) { Remove-Item -LiteralPath $etl }
}
