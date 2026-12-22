$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$d = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:LUMEN_DESKTOP_INPUT)) | ConvertFrom-Json
if ($d.action -eq 'programs') {
    [Environment]::GetFolderPath('Programs')
    exit
}
if ($d.action -eq 'shortcut') {
    Add-Type -AssemblyName System.Drawing
    $source = [Drawing.Image]::FromFile($d.logo)
    $image = New-Object Drawing.Bitmap 256,256
    $graphics = [Drawing.Graphics]::FromImage($image)
    $png = New-Object IO.MemoryStream
    try {
        $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.DrawImage($source, 0, 0, 256, 256)
        $image.Save($png, [Drawing.Imaging.ImageFormat]::Png)
        $file = [IO.File]::Open($d.target + '.ico', 'CreateNew', 'Write')
        try {
            # One 256px, 32-bit PNG at offset 22 in an ICO container.
            $header = [byte[]]@(0,0,1,0,1,0,0,0,0,0,1,0,32,0)
            $file.Write($header, 0, 14)
            $file.Write([BitConverter]::GetBytes([int]$png.Length), 0, 4)
            $file.Write([BitConverter]::GetBytes([int]22), 0, 4)
            $png.WriteTo($file)
        } finally { $file.Dispose() }
    } finally {
        $png.Dispose()
        $graphics.Dispose()
        $image.Dispose()
        $source.Dispose()
    }
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($d.target)
    $link.TargetPath = $d.executable
    $link.Arguments = $d.args
    $link.Description = 'Open Lumen'
    $link.IconLocation = $d.ico + ',0'
    $link.WindowStyle = 7
    $link.Save()
    if ($shell.CreateShortcut($d.target).Arguments -cne $d.args) { throw 'Incomplete shortcut' }
    exit
}

$path = 'HKCU:\Software\Classes\lumen'
$label = 'URL:Tuturuuu Lumen'
$choice = 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\lumen\UserChoice'
if (!(Test-Path -LiteralPath $path)) {
    if ((Test-Path -LiteralPath 'Registry::HKEY_CLASSES_ROOT\lumen') -or (Test-Path -LiteralPath $choice)) { exit }
    if ($d.action -eq 'status') { 'free'; exit }
    if ($d.action -ne 'register') { exit }
    [void](New-Item -Path $path)
    $root = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Classes\lumen', $true)
    $root.SetValue('', $label)
    $root.SetValue('URL Protocol', '')
    $command = $root.CreateSubKey('shell\open\command')
    $command.SetValue('', $d.command)
    'registered'
    exit
}
$root = Get-Item -LiteralPath $path
$command = $root.OpenSubKey('shell\open\command')
if (!$command -or
    $root.GetValue('') -cne $label -or $root.GetValue('URL Protocol') -cne '' -or
    $root.ValueCount -ne 2 -or $root.SubKeyCount -ne 1 -or
    $command.ValueCount -ne 1 -or $command.SubKeyCount -ne 0) { exit }
foreach ($branch in @('shell','shell\open')) {
    $key = $root.OpenSubKey($branch)
    if ($key.ValueCount -ne 0 -or $key.SubKeyCount -ne 1) { exit }
}
if ($d.action -eq 'register') {
    if (!$d.previous -or $command.GetValue('') -cne $d.previous) { exit }
    if ($d.command -cne $d.previous) {
        if ((Test-Path -LiteralPath $choice) -and (Get-Item -LiteralPath $choice).GetValue('ProgId') -ine 'lumen') { exit }
        $writer = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Classes\lumen\shell\open\command', $true)
        if ($writer.GetValue('') -cne $d.previous) { exit }
        $writer.SetValue('', $d.command)
    }
    'registered'
    exit
}
if ($command.GetValue('') -cne $d.command) { exit }
if ($d.action -eq 'status') {
    if (!(Test-Path -LiteralPath $choice) -or (Get-Item -LiteralPath $choice).GetValue('ProgId') -ieq 'lumen') { 'owned' }
    exit
}
if ($d.action -ne 'remove') { exit }
# Only empty branches are deletable, even if a new subkey appeared.
$classes = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Classes', $true)
foreach ($branch in @('lumen\shell\open\command','lumen\shell\open','lumen\shell','lumen')) {
    $classes.DeleteSubKey($branch)
}
'removed'
