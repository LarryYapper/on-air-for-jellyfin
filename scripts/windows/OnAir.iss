; Inno Setup Script for On Air for Jellyfin (Windows x64 Desktop Client)
; Compile with: iscc /DMyAppVersion=2.6.0 scripts\windows\OnAir.iss

#ifndef MyAppVersion
  #define MyAppVersion "2.6.0"
#endif

#define MyAppName "On Air"
#define MyAppPublisher "On Air"
#define MyAppURL "https://github.com/LarryYapper/on-air-for-jellyfin"
#define MyAppExeName "OnAir.exe"
#define MyAppMutex "OnAirDesktopAppMutex"

[Setup]
; Unique stable AppId so upgrades seamlessly replace existing installs without duplicating Add/Remove entries
AppId={{7B4E3C2A-9F1D-4A8B-B6E0-5D2F1A8C3E94}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
DefaultDirName={localappdata}\Programs\On Air
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
; Per-user install — zero UAC prompt!
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\..\dist
OutputBaseFilename=OnAir-Setup-x64
SetupIconFile=..\..\clients\windows\OnAir.Desktop\Assets\onair.ico
UninstallDisplayName={#MyAppName}
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
; Seamless in-app silent updates (/SILENT /CLOSEAPPLICATIONS /RESTARTAPPLICATIONS)
AppMutex={#MyAppMutex}
CloseApplications=force
CloseApplicationsFilter=*.exe,*.dll
RestartApplications=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
; Desktop shortcut checked by default (omit Flags: unchecked)
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\..\dist\OnAir-Windows-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#MyAppExeName}"; Flags: nowait postinstall skipifnotsilent; Check: ShouldRelaunchAfterSilentUpdate

[Code]
function ShouldRelaunchAfterSilentUpdate(): Boolean;
begin
  // If invoked silently by in-app updater with /RESTARTAPPLICATIONS and OnAir.exe already exited
  // cleanly before Restart Manager closed it, relaunch the upgraded app once install completes.
  Result := (Pos('/RESTARTAPPLICATIONS', Uppercase(GetCmdTail)) > 0) and (not CheckForMutexes('{#MyAppMutex}'));
end;
