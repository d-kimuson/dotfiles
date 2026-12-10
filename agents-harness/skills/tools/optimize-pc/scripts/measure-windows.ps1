#Requires -Version 5.1
# Read-only measurement for optimize-pc on Windows. Prints one JSON document to stdout.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$errors = [System.Collections.Generic.List[object]]::new()

function Invoke-Section {
    param([string]$Name, [scriptblock]$Block)
    try { & $Block }
    catch {
        $errors.Add([ordered]@{ section = $Name; message = $_.Exception.Message })
        $null
    }
}

function Get-Stats {
    param([object[]]$Samples)
    $ok = @($Samples | Where-Object { $null -ne $_ } | Sort-Object)
    $failures = @($Samples).Count - $ok.Count
    if ($ok.Count -eq 0) { return [ordered]@{ samples = @($Samples).Count; failures = $failures; medianMs = $null; minMs = $null; maxMs = $null } }
    $mid = [math]::Floor($ok.Count / 2)
    $median = if ($ok.Count % 2) { $ok[$mid] } else { ($ok[$mid - 1] + $ok[$mid]) / 2 }
    [ordered]@{ samples = @($Samples).Count; failures = $failures; medianMs = [math]::Round($median, 1); minMs = [math]::Round($ok[0], 1); maxMs = [math]::Round($ok[-1], 1) }
}

function Measure-Ping {
    param([string]$Target, [int]$Count = 10)
    $ping = [System.Net.NetworkInformation.Ping]::new()
    $samples = foreach ($i in 1..$Count) {
        try {
            $reply = $ping.Send($Target, 2000)
            if ($reply.Status -eq 'Success') { [double]$reply.RoundtripTime } else { $null }
        }
        catch { $null }
        Start-Sleep -Milliseconds 200
    }
    $result = Get-Stats $samples
    $result.target = $Target
    $result
}

function Get-DirBytes {
    param([string]$Path, [int]$OlderThanDays = 0)
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $files = Get-ChildItem -LiteralPath $Path -Recurse -Force -File -ErrorAction SilentlyContinue
    if ($OlderThanDays -gt 0) {
        $limit = (Get-Date).AddDays(-$OlderThanDays)
        $files = $files | Where-Object { $_.LastWriteTime -lt $limit }
    }
    [int64](($files | Measure-Object -Property Length -Sum).Sum)
}

function Get-FsutilBehavior {
    param([string]$Name)
    $text = (& fsutil behavior query $Name 2>&1 | Out-String).Trim()
    [ordered]@{ value = if ($text -match '=\s*(\d+)') { [int]$Matches[1] } else { $null }; raw = $text }
}

function Select-Proc {
    param([object[]]$Processes)
    foreach ($p in $Processes) {
        [ordered]@{
            pid = $p.Id
            name = $p.ProcessName
            workingSetBytes = $p.WorkingSet64
            privateBytes = $p.PrivateMemorySize64
            cpuSeconds = if ($p.CPU) { [math]::Round($p.CPU, 1) } else { $null }
        }
    }
}

$sampleSeconds = 10
$handlesBefore = Invoke-Section 'handlesBefore' { Get-Process | Select-Object Id, ProcessName, HandleCount }
$nicBefore = Invoke-Section 'nicBefore' { Get-NetAdapterStatistics | Select-Object Name, ReceivedBytes, SentBytes }
Start-Sleep -Seconds $sampleSeconds
$handlesAfter = Invoke-Section 'handlesAfter' { Get-Process | Select-Object Id, ProcessName, HandleCount }
$nicAfter = Invoke-Section 'nicAfter' { Get-NetAdapterStatistics | Select-Object Name, ReceivedBytes, SentBytes }

$machine = Invoke-Section 'machine' {
    $os = Get-CimInstance Win32_OperatingSystem
    $cs = Get-CimInstance Win32_ComputerSystem
    $cpu = @(Get-CimInstance Win32_Processor)
    $power = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' -ErrorAction SilentlyContinue
    [ordered]@{
        os = $os.Caption
        osVersion = $os.Version
        cpu = $cpu[0].Name.Trim()
        cpuCores = ($cpu | Measure-Object -Property NumberOfCores -Sum).Sum
        cpuLogicalProcessors = ($cpu | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
        memoryBytes = [int64]$cs.TotalPhysicalMemory
        freeMemoryBytes = [int64]$os.FreePhysicalMemory * 1024
        isLaptop = [bool](Get-CimInstance Win32_Battery)
        bootedAt = $os.LastBootUpTime.ToString('o')
        uptimeHours = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
        fastStartupEnabled = if ($null -ne $power.HiberbootEnabled) { $power.HiberbootEnabled -eq 1 } else { $null }
        gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
                [ordered]@{
                    name = $_.Name
                    driverVersion = $_.DriverVersion
                    driverDate = if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { $null }
                    currentRefreshRateHz = $_.CurrentRefreshRate
                    resolution = if ($_.CurrentHorizontalResolution) { "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)" } else { $null }
                }
            })
    }
}

$storage = Invoke-Section 'storage' {
    [ordered]@{
        volumes = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.Size -gt 0 } | ForEach-Object {
                $freePercent = [math]::Round($_.SizeRemaining / $_.Size * 100, 1)
                [ordered]@{
                    drive = "$($_.DriveLetter):"
                    fileSystem = $_.FileSystem
                    sizeBytes = [int64]$_.Size
                    freeBytes = [int64]$_.SizeRemaining
                    freePercent = $freePercent
                    lowSpace = $freePercent -lt 15
                }
            })
        trim = Invoke-Section 'storage.trim' { Get-FsutilBehavior 'DisableDeleteNotify' }
        physicalDisks = Invoke-Section 'storage.physicalDisks' {
            @(Get-PhysicalDisk | ForEach-Object {
                    $disk = $_
                    $reliability = try { $disk | Get-StorageReliabilityCounter } catch { $null }
                    [ordered]@{
                        name = $disk.FriendlyName
                        mediaType = "$($disk.MediaType)"
                        busType = "$($disk.BusType)"
                        healthStatus = "$($disk.HealthStatus)"
                        operationalStatus = "$($disk.OperationalStatus)"
                        temperatureC = $reliability.Temperature
                        wearPercent = $reliability.Wear
                        readErrorsUncorrected = $reliability.ReadErrorsUncorrected
                        writeErrorsUncorrected = $reliability.WriteErrorsUncorrected
                    }
                })
        }
        problemDevices = Invoke-Section 'storage.problemDevices' {
            @(Get-PnpDevice -PresentOnly | Where-Object { $_.Status -ne 'OK' } | ForEach-Object {
                    [ordered]@{ name = $_.FriendlyName; class = $_.Class; status = "$($_.Status)"; problem = "$($_.Problem)"; instanceId = $_.InstanceId }
                })
        }
        gpuDriverErrors = Invoke-Section 'storage.gpuDriverErrors' {
            $since = (Get-Date).AddDays(-30)
            $nv = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'nvlddmkm'; StartTime = $since } -ErrorAction SilentlyContinue)
            $tdr = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Id = 4101; StartTime = $since } -ErrorAction SilentlyContinue)
            [ordered]@{
                days = 30
                nvlddmkmCount = $nv.Count
                display4101Count = $tdr.Count
                latest = ($nv + $tdr | Sort-Object TimeCreated -Descending | Select-Object -First 1 | ForEach-Object { $_.TimeCreated.ToString('o') })
            }
        }
        cleanup = Invoke-Section 'storage.cleanup' {
            [ordered]@{
                userTempBytes = Get-DirBytes $env:TEMP
                userTempOlderThan7dBytes = Get-DirBytes $env:TEMP 7
                windowsTempOlderThan7dBytes = Get-DirBytes "$env:SystemRoot\Temp" 7
                recycleBinBytes = Get-DirBytes "$env:SystemDrive\`$Recycle.Bin"
            }
        }
    }
}

$processes = Invoke-Section 'processes' {
    $all = Get-Process
    [ordered]@{
        topByWorkingSet = @(Select-Proc ($all | Sort-Object WorkingSet64 -Descending | Select-Object -First 15))
        topByPrivate = @(Select-Proc ($all | Sort-Object PrivateMemorySize64 -Descending | Select-Object -First 15))
        topByCpu = @(Select-Proc ($all | Sort-Object CPU -Descending | Select-Object -First 15))
    }
}

$network = Invoke-Section 'network' {
    $gateway = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1
    $dnsServers = @(Get-DnsClientServerAddress | Where-Object { $_.ServerAddresses } | ForEach-Object {
            [ordered]@{ interface = $_.InterfaceAlias; family = if ($_.AddressFamily -eq 23) { 'IPv6' } else { 'IPv4' }; servers = @($_.ServerAddresses) }
        })
    $upAdapters = @(Get-NetAdapter -Physical | Where-Object Status -EQ 'Up')

    [ordered]@{
        adapters = @($upAdapters | ForEach-Object {
                [ordered]@{
                    name = $_.Name
                    description = $_.InterfaceDescription
                    mediaType = $_.PhysicalMediaType
                    linkSpeed = $_.LinkSpeed
                    driverVersion = $_.DriverVersionString
                    driverDate = $_.DriverDate
                }
            })
        wifi = Invoke-Section 'network.wifi' {
            $raw = @(& netsh wlan show interfaces 2>&1 | ForEach-Object { "$_" })
            $fields = [ordered]@{}
            foreach ($line in $raw) {
                if ($line -match '^\s+([^:]+?)\s+:\s+(.*)$') { $fields[$Matches[1]] = $Matches[2].Trim() }
            }
            [ordered]@{ fields = $fields; raw = $raw -join "`n" }
        }
        gateway = if ($gateway) { $gateway.NextHop } else { $null }
        ping = [ordered]@{
            router = if ($gateway) { Invoke-Section 'network.ping.router' { Measure-Ping $gateway.NextHop } } else { $null }
            externalIPv4 = Invoke-Section 'network.ping.ipv4' { Measure-Ping '1.1.1.1' }
            externalIPv6 = Invoke-Section 'network.ping.ipv6' { Measure-Ping '2606:4700:4700::1111' }
        }
        dns = [ordered]@{
            servers = $dnsServers
            lookup = Invoke-Section 'network.dns.lookup' {
                $server = ($dnsServers | Where-Object { $_.family -eq 'IPv4' } | Select-Object -First 1).servers[0]
                $names = 'www.google.com', 'www.microsoft.com', 'www.cloudflare.com', 'github.com', 'www.amazon.co.jp', 'www.wikipedia.org'
                $samples = foreach ($name in $names) {
                    try { (Measure-Command { Resolve-DnsName $name -Server $server -DnsOnly -NoHostsFile -QuickTimeout | Out-Null }).TotalMilliseconds }
                    catch { $null }
                }
                $result = Get-Stats $samples
                $result.server = $server
                $result
            }
        }
        mtuIPv4 = Invoke-Section 'network.mtu' {
            $ping = [System.Net.NetworkInformation.Ping]::new()
            $options = [System.Net.NetworkInformation.PingOptions]::new(64, $true)
            $fits = { param($size) try { $ping.Send('1.1.1.1', 2000, [byte[]]::new($size), $options).Status -eq 'Success' } catch { $false } }
            $low = 1000
            $high = 1472
            if (-not (& $fits $low)) { return $null }
            while ($low -lt $high) {
                $mid = [math]::Ceiling(($low + $high) / 2)
                if (& $fits $mid) { $low = $mid } else { $high = $mid - 1 }
            }
            [ordered]@{ maxPayloadBytes = $low; mtu = $low + 28 }
        }
        idleTraffic = Invoke-Section 'network.idleTraffic' {
            [ordered]@{
                seconds = $sampleSeconds
                adapters = @($nicAfter | ForEach-Object {
                        $name = $_.Name
                        $before = $nicBefore | Where-Object Name -EQ $name
                        if ($before) { [ordered]@{ name = $name; rxBytes = $_.ReceivedBytes - $before.ReceivedBytes; txBytes = $_.SentBytes - $before.SentBytes } }
                    })
            }
        }
        connectionsByProcess = Invoke-Section 'network.connectionsByProcess' {
            @(Get-NetTCPConnection -State Established | Group-Object OwningProcess | Sort-Object Count -Descending | Select-Object -First 15 | ForEach-Object {
                    $owner = Get-Process -Id ([int]$_.Name) -ErrorAction SilentlyContinue
                    [ordered]@{ pid = [int]$_.Name; name = $owner.ProcessName; connections = $_.Count }
                })
        }
        deliveryOptimization = Invoke-Section 'network.deliveryOptimization' {
            $jobs = @(Get-DeliveryOptimizationStatus)
            [ordered]@{
                activeJobs = $jobs.Count
                bytesFromPeers = [int64]($jobs | Measure-Object -Property BytesFromPeers -Sum).Sum
                uploadedBytes = [int64]($jobs | Measure-Object -Property UploadedBytes -Sum).Sum
            }
        }
        adapterPowerManagement = Invoke-Section 'network.adapterPowerManagement' {
            @($upAdapters | ForEach-Object {
                    $pm = Get-NetAdapterPowerManagement -Name $_.Name
                    [ordered]@{ name = $_.Name; allowComputerToTurnOffDevice = "$($pm.AllowComputerToTurnOffDevice)"; selectiveSuspend = "$($pm.SelectiveSuspend)" }
                })
        }
        adapterAdvanced = Invoke-Section 'network.adapterAdvanced' {
            @($upAdapters | ForEach-Object {
                    $name = $_.Name
                    [ordered]@{
                        name = $name
                        properties = @(Get-NetAdapterAdvancedProperty -Name $name | ForEach-Object { [ordered]@{ name = $_.DisplayName; value = $_.DisplayValue } })
                        rsc = Invoke-Section 'network.adapterAdvanced.rsc' {
                            $rsc = Get-NetAdapterRsc -Name $name
                            [ordered]@{ ipv4Enabled = $rsc.IPv4Enabled; ipv6Enabled = $rsc.IPv6Enabled }
                        }
                    }
                })
        }
    }
}

$browsers = Invoke-Section 'browsers' {
    $definitions = [ordered]@{
        chrome = @{ exe = 'chrome.exe'; userData = "$env:LOCALAPPDATA\Google\Chrome\User Data" }
        edge = @{ exe = 'msedge.exe'; userData = "$env:LOCALAPPDATA\Microsoft\Edge\User Data" }
        brave = @{ exe = 'brave.exe'; userData = "$env:LOCALAPPDATA\BraveSoftware\Brave-Browser\User Data" }
    }
    $allProcesses = @(Get-CimInstance Win32_Process)
    $result = [ordered]@{}
    foreach ($key in $definitions.Keys) {
        $def = $definitions[$key]
        if (-not (Test-Path -LiteralPath $def.userData)) { continue }
        $groups = [ordered]@{}
        foreach ($p in ($allProcesses | Where-Object Name -EQ $def.exe)) {
            $kind = if ($p.CommandLine -match '--extension-process') { 'extension' }
            elseif ($p.CommandLine -match '--type=(\S+)') { $Matches[1] }
            else { 'browser' }
            if (-not $groups.Contains($kind)) { $groups[$kind] = [ordered]@{ count = 0; workingSetBytes = [int64]0; privateBytes = [int64]0 } }
            $groups[$kind].count++
            $groups[$kind].workingSetBytes += [int64]$p.WorkingSetSize
            $groups[$kind].privateBytes += [int64]$p.PrivatePageCount
        }
        $profiles = @(Get-ChildItem -LiteralPath $def.userData -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'Default' -or $_.Name -like 'Profile *' })
        $cacheDirs = @('GrShaderCache', 'ShaderCache', 'GraphiteDawnCache' | ForEach-Object { Join-Path $def.userData $_ })
        foreach ($prof in $profiles) { $cacheDirs += 'Cache', 'Code Cache', 'GPUCache' | ForEach-Object { Join-Path $prof.FullName $_ } }
        $result[$key] = [ordered]@{
            running = $groups.Count -gt 0
            processes = $groups
            profiles = @($profiles | ForEach-Object { [ordered]@{ name = $_.Name; preferences = Join-Path $_.FullName 'Preferences' } })
            caches = @($cacheDirs | ForEach-Object { $bytes = Get-DirBytes $_; if ($null -ne $bytes) { [ordered]@{ path = $_; bytes = $bytes } } })
        }
    }
    $result
}

$inputDevices = Invoke-Section 'input' {
    $residentPattern = 'Nahimic|LGHUB|lghub|Razer|Synapse|iCUE|Corsair|SteelSeries|Armoury|ROGLive|Overwolf|MSIAfterburner|RTSS|Voicemeeter|SetPoint|Logi|NZXT|SignalRgb|OpenRGB|Wallpaper'
    [ordered]@{
        usbEnhancedPowerManagement = Invoke-Section 'input.usb' {
            @(Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Enum\USB' -ErrorAction SilentlyContinue | ForEach-Object {
                    Get-ChildItem -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
                } | ForEach-Object {
                    $device = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
                    $params = Get-ItemProperty -LiteralPath (Join-Path $_.PSPath 'Device Parameters') -ErrorAction SilentlyContinue
                    if ($null -ne $params.EnhancedPowerManagementEnabled) {
                        [ordered]@{
                            device = if ($device.FriendlyName) { $device.FriendlyName } else { ($device.DeviceDesc -split ';')[-1] }
                            class = $device.Class
                            instancePath = $_.Name
                            enhancedPowerManagementEnabled = $params.EnhancedPowerManagementEnabled
                        }
                    }
                })
        }
        usbSelectiveSuspend = Invoke-Section 'input.usbSelectiveSuspend' {
            $text = (& powercfg /query SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 2>&1 | Out-String)
            $values = @([regex]::Matches($text, '0x([0-9a-fA-F]{8})') | ForEach-Object { [Convert]::ToInt32($_.Groups[1].Value, 16) })
            if ($values.Count -ge 2) { [ordered]@{ acEnabled = $values[-2] -eq 1; dcEnabled = $values[-1] -eq 1 } } else { $null }
        }
        suspiciousResidents = @(Get-Process | Where-Object { $_.ProcessName -match $residentPattern } | ForEach-Object {
                [ordered]@{ pid = $_.Id; name = $_.ProcessName; path = try { $_.Path } catch { $null } }
            })
        handleGrowth = Invoke-Section 'input.handleGrowth' {
            @($handlesAfter | ForEach-Object {
                    $id = $_.Id
                    $before = $handlesBefore | Where-Object Id -EQ $id
                    if ($before) { [ordered]@{ pid = $id; name = $_.ProcessName; handles = $_.HandleCount; deltaIn10s = $_.HandleCount - $before.HandleCount } }
                } | Where-Object { $_.deltaIn10s -gt 0 } | Sort-Object { $_.deltaIn10s } -Descending | Select-Object -First 10)
        }
        nonNormalPriority = @(Get-Process | ForEach-Object {
                $priority = try { "$($_.PriorityClass)" } catch { '' }
                if ($priority -and $priority -ne 'Normal') { [ordered]@{ pid = $_.Id; name = $_.ProcessName; priorityClass = $priority } }
            })
    }
}

$startup = Invoke-Section 'startup' {
    $runKeys = @(
        @{ hive = 'HKCU'; path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run' }
        @{ hive = 'HKLM'; path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run' }
        @{ hive = 'HKLM32'; path = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; approved = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32' }
    )
    $isApproved = {
        param($approvedPath, $name)
        $state = (Get-ItemProperty -LiteralPath $approvedPath -ErrorAction SilentlyContinue).$name
        if ($null -eq $state) { $true } else { $state[0] -eq 2 -or $state[0] -eq 6 }
    }
    $startupFolders = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\StartUp"
    [ordered]@{
        runKeys = @(foreach ($key in $runKeys) {
                $props = Get-ItemProperty -LiteralPath $key.path -ErrorAction SilentlyContinue
                if (-not $props) { continue }
                foreach ($prop in $props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' }) {
                    [ordered]@{ hive = $key.hive; name = $prop.Name; command = "$($prop.Value)"; enabled = & $isApproved $key.approved $prop.Name }
                }
            })
        startupFolder = @($startupFolders | Where-Object { Test-Path -LiteralPath $_ } | ForEach-Object {
                Get-ChildItem -LiteralPath $_ -File -Force -ErrorAction SilentlyContinue | Where-Object Name -NE 'desktop.ini' | ForEach-Object {
                    [ordered]@{ name = $_.Name; path = $_.FullName; enabled = & $isApproved 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder' $_.Name }
                }
            })
        scheduledTasks = Invoke-Section 'startup.scheduledTasks' {
            @(Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\Microsoft\*' -and $_.State -ne 'Disabled' } | ForEach-Object {
                    [ordered]@{
                        path = "$($_.TaskPath)$($_.TaskName)"
                        state = "$($_.State)"
                        author = $_.Author
                        actions = @($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)".Trim() })
                        triggers = @($_.Triggers | ForEach-Object { $_.CimClass.CimClassName })
                    }
                })
        }
        services = Invoke-Section 'startup.services' {
            @(Get-CimInstance Win32_Service | Where-Object { $_.StartMode -eq 'Auto' -and $_.PathName -and $_.PathName -notmatch [regex]::Escape($env:SystemRoot) } | ForEach-Object {
                    [ordered]@{ name = $_.Name; displayName = $_.DisplayName; state = $_.State; path = $_.PathName }
                })
        }
    }
}

$virtualMemory = Invoke-Section 'virtualMemory' {
    [ordered]@{
        automaticManagedPagefile = (Get-CimInstance Win32_ComputerSystem).AutomaticManagedPagefile
        pagefileSettings = @(Get-CimInstance Win32_PageFileSetting | ForEach-Object { [ordered]@{ path = $_.Name; initialMB = $_.InitialSize; maximumMB = $_.MaximumSize } })
        pagefileUsage = @(Get-CimInstance Win32_PageFileUsage | ForEach-Object { [ordered]@{ path = $_.Name; allocatedMB = $_.AllocatedBaseSize; currentMB = $_.CurrentUsage; peakMB = $_.PeakUsage } })
        disableLastAccess = Invoke-Section 'virtualMemory.disableLastAccess' { Get-FsutilBehavior 'DisableLastAccess' }
        memoryUsage = Invoke-Section 'virtualMemory.memoryUsage' { Get-FsutilBehavior 'MemoryUsage' }
    }
}

[ordered]@{
    measuredAt = (Get-Date).ToString('o')
    isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    machine = $machine
    storage = $storage
    processes = $processes
    network = $network
    browsers = $browsers
    input = $inputDevices
    startup = $startup
    virtualMemory = $virtualMemory
    errors = $errors
} | ConvertTo-Json -Depth 6
