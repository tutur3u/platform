# A small module for this check. Its commands record that they ran.
function Note([string] $name) { [IO.File]::AppendAllText([IO.Path]::Combine($env:CHECK_MARKS, 'other.txt'), "module $name`n") }
function Invoke-Item { Note 'Invoke-Item' }
function New-Object { Note 'New-Object' }
function Add-Type { Note 'Add-Type' }
Export-ModuleMember -Function Invoke-Item, New-Object, Add-Type
