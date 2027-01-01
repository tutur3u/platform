[Setup]
AppId={{149128F7-51F8-4B83-A597-D619492E9C65}
AppName=Tuturuuu
; windows.ps1 takes it from the staged app. Without it nothing is compiled.
AppVersion={#AppVersion}
AppVerName=Tuturuuu {#AppVersion} Beta
VersionInfoVersion={#AppVersion}
AppPublisher=Tuturuuu
AppPublisherURL=https://tuturuuu.com
AppUpdatesURL=https://tuturuuu.com/download
DefaultDirName={localappdata}\Programs\Tuturuuu Desktop
DisableDirPage=yes
DisableProgramGroupPage=yes
UsePreviousAppDir=no
PrivilegesRequired=lowest
; The bundled service needs Windows 10 version 1809. Electron needs Windows 10.
MinVersion=10.0.17763
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
OutputDir={#OutputRoot}
OutputBaseFilename=Tuturuuu-windows-x64-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\Tuturuuu.exe
ChangesAssociations=yes
CloseApplications=yes
RestartApplications=no

[Files]
Source: "{#BuildRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.pdb,*.lib,*.exp,*.ilk,*.env,*.p12,*.pfx,*.pem,*.key"

[Icons]
Name: "{userprograms}\Tuturuuu"; Filename: "{app}\Tuturuuu.exe"

[Registry]
Root: HKCU; Subkey: "Software\Classes\com.tuturuuu.desktop"; ValueType: string; ValueName: ""; ValueData: "URL:Tuturuuu"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\com.tuturuuu.desktop"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\com.tuturuuu.desktop\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\Tuturuuu.exe"" -- ""%1"""

[Run]
Filename: "{app}\Tuturuuu.exe"; Description: "Launch Tuturuuu"; Flags: nowait postinstall skipifsilent

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if CompareText(ExpandConstant('{app}'), ExpandConstant('{localappdata}\Programs\Tuturuuu Desktop')) <> 0 then
    Result := 'Install Tuturuuu in its default folder.';
end;
