# Install the standalone Lumen executable on Windows x64 without Bun, Git, or administrator access.
# All downloads are pinned to the same tag after resolving the latest VERSION.

& {
    Set-StrictMode -Version Latest
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'

    $releasesBase = 'https://github.com/tutur3u/platform/releases/'
    $cdnHosts = @('release-assets.githubusercontent.com', 'objects.githubusercontent.com')
    $assetName = 'lumen-windows-x64.exe'
    $maxVersionBytes = 64
    $maxSumsBytes = 65536
    $maxBinaryBytes = 536870912

    function Fail-Lumen {
        param([Parameter(Mandatory = $true)][string]$Message)
        throw "Lumen: $Message"
    }

    function Test-PathEntryExists {
        param([Parameter(Mandatory = $true)][string]$Path)
        return (Test-Path -LiteralPath $Path) -or ($null -ne (Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue))
    }

    function Test-ReparsePoint {
        param([Parameter(Mandatory = $true)][string]$Path)
        $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
        if ($null -eq $item) { return $false }
        return [bool]($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)
    }

    function Test-AllowedUri {
        param([Uri]$Uri)
        if ($null -eq $Uri) { return $false }
        if ($Uri.Scheme -cne 'https') { return $false }
        if (-not [string]::IsNullOrEmpty($Uri.UserInfo)) { return $false }
        if (-not $Uri.IsDefaultPort) { return $false }
        if ($Uri.AbsoluteUri.StartsWith($releasesBase, [System.StringComparison]::Ordinal)) {
            return $true
        }
        return $cdnHosts -contains $Uri.Host.ToLowerInvariant()
    }

    function Invoke-LumenDownload {
        param(
            [Parameter(Mandatory = $true)][string]$Url,
            [Parameter(Mandatory = $true)][string]$Destination,
            [Parameter(Mandatory = $true)][int64]$MaxBytes,
            [Parameter(Mandatory = $true)][int]$MaxSeconds,
            [Parameter(Mandatory = $true)][string]$Label
        )

        $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
        [Uri]$currentUri = $null
        try {
            $currentUri = [Uri]::new($Url)
        } catch {
            Fail-Lumen "Invalid download address for $Label."
        }

        for ($hop = 0; $hop -le 5; $hop++) {
            if (-not (Test-AllowedUri $currentUri)) {
                Fail-Lumen "Refused untrusted download address for $Label."
            }

            $request = [System.Net.HttpWebRequest]([System.Net.WebRequest]::CreateHttp($currentUri))
            $request.Method = 'GET'
            $request.AllowAutoRedirect = $false
            $request.Timeout = 15000
            $request.ReadWriteTimeout = 30000
            $request.UserAgent = 'lumen-installer'
            $request.UseDefaultCredentials = $false
            $request.PreAuthenticate = $false
            $request.CookieContainer = $null

            $response = $null
            try {
                try {
                    $response = [System.Net.HttpWebResponse]$request.GetResponse()
                } catch [System.Net.WebException] {
                    $webResp = $_.Exception.Response
                    if ($webResp -is [System.Net.HttpWebResponse]) {
                        $response = [System.Net.HttpWebResponse]$webResp
                    } else {
                        Fail-Lumen "Could not download $Label."
                    }
                }

                $statusCode = [int]$response.StatusCode
                if ($statusCode -ge 300 -and $statusCode -lt 400) {
                    $location = $response.Headers['Location']
                    $response.Dispose()
                    $response = $null
                    if ([string]::IsNullOrWhiteSpace($location)) {
                        Fail-Lumen "Could not download $Label."
                    }
                    try {
                        $currentUri = [Uri]::new($currentUri, $location)
                    } catch {
                        Fail-Lumen "Could not download $Label."
                    }
                    continue
                }

                if ($statusCode -ne 200) {
                    Fail-Lumen "Could not download $Label."
                }

                if ($response.ContentLength -gt $MaxBytes) {
                    Fail-Lumen "Unexpected size for $Label."
                }

                $responseStream = $response.GetResponseStream()
                if ($null -eq $responseStream) {
                    Fail-Lumen "Could not download $Label."
                }

                $fileStream = $null
                try {
                    $fileStream = [System.IO.FileStream]::new(
                        $Destination,
                        [System.IO.FileMode]::CreateNew,
                        [System.IO.FileAccess]::Write,
                        [System.IO.FileShare]::None
                    )
                    $buffer = New-Object byte[] 65536
                    [int64]$totalBytes = 0
                    while ($true) {
                        $read = $responseStream.Read($buffer, 0, $buffer.Length)
                        if ($read -le 0) { break }
                        $totalBytes += $read
                        if ($totalBytes -gt $MaxBytes) {
                            Fail-Lumen "Unexpected size for $Label."
                        }
                        if ($stopwatch.Elapsed.TotalSeconds -gt $MaxSeconds) {
                            Fail-Lumen "Timed out downloading $Label."
                        }
                        $fileStream.Write($buffer, 0, $read)
                    }
                    $fileStream.Flush($true)
                    if ($totalBytes -le 0) {
                        Fail-Lumen "Unexpected size for $Label."
                    }
                    return $totalBytes
                } finally {
                    if ($null -ne $fileStream) { $fileStream.Dispose() }
                    $responseStream.Dispose()
                }
            } finally {
                if ($null -ne $response) { $response.Dispose() }
            }
        }

        Fail-Lumen "Could not download $Label."
    }

    function Test-PathContainsDir {
        param(
            [string]$PathValue,
            [Parameter(Mandatory = $true)][string]$Directory
        )
        if ([string]::IsNullOrWhiteSpace($PathValue)) { return $false }
        $normalizedTarget = $Directory.Trim().TrimEnd('\')
        foreach ($entry in ($PathValue -split ';')) {
            if ([string]::IsNullOrWhiteSpace($entry)) { continue }
            $expanded = [Environment]::ExpandEnvironmentVariables($entry.Trim()).TrimEnd('\')
            if ($expanded.Equals($normalizedTarget, [System.StringComparison]::OrdinalIgnoreCase)) {
                return $true
            }
        }
        return $false
    }

    function Add-LumenToPath {
        param([Parameter(Mandatory = $true)][string]$Directory)

        if (-not (Test-PathContainsDir -PathValue $env:Path -Directory $Directory)) {
            if ([string]::IsNullOrWhiteSpace($env:Path)) {
                $env:Path = $Directory
            } else {
                $env:Path = "$($env:Path.TrimEnd(';'));$Directory"
            }
        }

        try {
            $envKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
            try {
                $rawPath = ''
                if ($null -ne $envKey) {
                    $existing = $envKey.GetValue(
                        'Path',
                        '',
                        [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames
                    )
                    if ($null -ne $existing) { $rawPath = [string]$existing }
                }

                if (-not (Test-PathContainsDir -PathValue $rawPath -Directory $Directory)) {
                    $updated = if ([string]::IsNullOrWhiteSpace($rawPath)) {
                        $Directory
                    } else {
                        "$($rawPath.TrimEnd(';'));$Directory"
                    }

                    if ($rawPath.Contains('%') -and $null -ne $envKey) {
                        $envKey.SetValue('Path', $updated, [Microsoft.Win32.RegistryValueKind]::ExpandString)
                    } else {
                        [Environment]::SetEnvironmentVariable('Path', $updated, 'User')
                    }
                }
            } finally {
                if ($null -ne $envKey) { $envKey.Dispose() }
            }
            return $true
        } catch {
            Write-Warning "Could not persist $Directory to your user PATH. Run Lumen directly at $(Join-Path $Directory 'lumen.exe')."
            return $false
        }
    }

    function Invoke-VersionProbe {
        param(
            [Parameter(Mandatory = $true)][string]$Executable,
            [Parameter(Mandatory = $true)][string]$TempDir
        )

        $psi = [System.Diagnostics.ProcessStartInfo]::new()
        $psi.FileName = $Executable
        $psi.Arguments = '--version'
        $psi.WorkingDirectory = $TempDir
        $psi.UseShellExecute = $false
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.CreateNoWindow = $true
        $psi.EnvironmentVariables.Clear()

        $systemRoot = [Environment]::GetEnvironmentVariable('SystemRoot')
        if ([string]::IsNullOrWhiteSpace($systemRoot)) { $systemRoot = 'C:\Windows' }
        $winDir = [Environment]::GetEnvironmentVariable('WINDIR')
        if ([string]::IsNullOrWhiteSpace($winDir)) { $winDir = $systemRoot }
        $psi.EnvironmentVariables['SystemRoot'] = $systemRoot
        $psi.EnvironmentVariables['WINDIR'] = $winDir
        $psi.EnvironmentVariables['USERPROFILE'] = $TempDir
        $psi.EnvironmentVariables['LOCALAPPDATA'] = $TempDir
        $psi.EnvironmentVariables['TEMP'] = $TempDir
        $psi.EnvironmentVariables['TMP'] = $TempDir
        $psi.EnvironmentVariables['LUMEN_HOME'] = Join-Path $TempDir '.lumen'

        $process = [System.Diagnostics.Process]::new()
        $process.StartInfo = $psi
        try {
            if (-not $process.Start()) {
                return $null
            }
            $stdoutTask = $process.StandardOutput.ReadToEndAsync()
            $stderrTask = $process.StandardError.ReadToEndAsync()
            if (-not $process.WaitForExit(15000)) {
                try { $process.Kill() } catch {}
                return $null
            }
            [void]$stdoutTask.Wait(5000)
            [void]$stderrTask.Wait(5000)
            if ($process.ExitCode -ne 0) {
                return $null
            }
            return $stdoutTask.Result.Trim()
        } finally {
            $process.Dispose()
        }
    }

    function Install-Lumen {
        $isWindowsVar = Get-Variable -Name IsWindows -ErrorAction SilentlyContinue
        if ($null -ne $isWindowsVar -and -not $isWindowsVar.Value) {
            Fail-Lumen 'This installer is for Windows x64 only.'
        }

        $arch = [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITEW6432')
        if ([string]::IsNullOrWhiteSpace($arch)) {
            $arch = [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE')
        }
        if (-not [Environment]::Is64BitOperatingSystem -or $arch -ne 'AMD64') {
            Fail-Lumen 'Supported platform is Windows x64 (AMD64).'
        }

        $localAppData = [Environment]::GetEnvironmentVariable('LOCALAPPDATA')
        if ([string]::IsNullOrWhiteSpace($localAppData) -or -not [System.IO.Path]::IsPathRooted($localAppData)) {
            Fail-Lumen 'LOCALAPPDATA must be set to an absolute directory path.'
        }

        $lumenRoot = Join-Path $localAppData 'Lumen'
        $binDir = Join-Path $lumenRoot 'bin'
        $target = Join-Path $binDir 'lumen.exe'

        foreach ($dir in @($lumenRoot, $binDir)) {
            if (Test-ReparsePoint $dir) {
                Fail-Lumen 'The installation directory cannot be a symbolic link or junction.'
            }
            if (-not (Test-Path -LiteralPath $dir)) {
                New-Item -ItemType Directory -Path $dir -Force | Out-Null
            }
        }

        if (Test-PathEntryExists $target) {
            Fail-Lumen "$target already exists. To upgrade a trusted Lumen installation, run lumen update."
        }

        try {
            $tls = [System.Net.SecurityProtocolType]::Tls12
            if ([Enum]::GetNames([System.Net.SecurityProtocolType]) -contains 'Tls13') {
                $tls = $tls -bor [System.Net.SecurityProtocolType]::Tls13
            }
            [System.Net.ServicePointManager]::SecurityProtocol = $tls
        } catch {
            [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
        }

        $tempDir = Join-Path $binDir ('.lumen-install-' + [Guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
        try {
            $versionFile = Join-Path $tempDir 'VERSION'
            [void](Invoke-LumenDownload `
                -Url "${releasesBase}download/lumen-latest/VERSION" `
                -Destination $versionFile `
                -MaxBytes $maxVersionBytes `
                -MaxSeconds 30 `
                -Label 'VERSION')

            $rawVersion = [System.IO.File]::ReadAllText($versionFile, [System.Text.Encoding]::UTF8)
            if ($rawVersion.EndsWith("`r`n", [System.StringComparison]::Ordinal)) {
                $version = $rawVersion.Substring(0, $rawVersion.Length - 2)
            } elseif ($rawVersion.EndsWith("`n", [System.StringComparison]::Ordinal)) {
                $version = $rawVersion.Substring(0, $rawVersion.Length - 1)
            } else {
                $version = $rawVersion
            }

            if ($version -cnotmatch '^(?:0|[1-9][0-9]{0,8})\.(?:0|[1-9][0-9]{0,8})\.(?:0|[1-9][0-9]{0,8})$') {
                Fail-Lumen 'Invalid release version.'
            }

            $releaseUrl = "${releasesBase}download/lumen-v${version}/"
            $sumsFile = Join-Path $tempDir 'SHA256SUMS'
            [void](Invoke-LumenDownload `
                -Url "${releaseUrl}SHA256SUMS" `
                -Destination $sumsFile `
                -MaxBytes $maxSumsBytes `
                -MaxSeconds 30 `
                -Label 'SHA256SUMS')

            $sumsText = [System.IO.File]::ReadAllText($sumsFile, [System.Text.Encoding]::UTF8)
            $matchedLines = @()
            foreach ($line in ($sumsText -split '\r?\n')) {
                if ([string]::IsNullOrEmpty($line)) { continue }
                $parts = $line -split '\s+'
                if ($parts.Count -ge 2 -and $parts[1] -ceq $assetName) {
                    $matchedLines += $line
                }
            }
            $sumPattern = '^([0-9a-f]{64})  ' + [Regex]::Escape($assetName) + '$'
            if ($matchedLines.Count -ne 1 -or -not ($matchedLines[0] -cmatch $sumPattern)) {
                Fail-Lumen 'Missing, invalid or duplicate SHA-256 checksum.'
            }
            $expectedHash = $Matches[1]

            $stagedExe = Join-Path $tempDir 'lumen.exe'
            [void](Invoke-LumenDownload `
                -Url "${releaseUrl}${assetName}" `
                -Destination $stagedExe `
                -MaxBytes $maxBinaryBytes `
                -MaxSeconds 300 `
                -Label $assetName)

            $actualHash = (Get-FileHash -LiteralPath $stagedExe -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actualHash -cne $expectedHash) {
                Fail-Lumen 'Download failed SHA-256 verification.'
            }

            $probedVersion = Invoke-VersionProbe -Executable $stagedExe -TempDir $tempDir
            if ($null -eq $probedVersion -or $probedVersion -cne $version) {
                Fail-Lumen 'The downloaded Lumen failed its version check.'
            }

            if ((Test-ReparsePoint $binDir) -or (Test-PathEntryExists $target)) {
                Fail-Lumen 'Could not install Lumen. Check permissions and other installations.'
            }

            # Two-argument File.Move fails if target already exists, preventing overwrites.
            try {
                [System.IO.File]::Move($stagedExe, $target)
            } catch {
                Fail-Lumen 'Could not install Lumen. Check permissions and other installations.'
            }

            $pathPersisted = Add-LumenToPath -Directory $binDir

            Write-Output "Installed Lumen $version."
            Write-Output "Location: $target"
            Write-Output 'Start with: lumen start'
            Write-Output 'Update with: lumen update'
            if (-not $pathPersisted) {
                Write-Output "Or run directly: & `"$target`" start"
            }
        } finally {
            if (Test-Path -LiteralPath $tempDir) {
                Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }

    # Keep this call last so an incomplete script cannot start the installation.
    Install-Lumen
}
