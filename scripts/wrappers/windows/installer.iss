#ifndef AppVersion
  #define AppVersion "1.2.0"
#endif
#ifndef SourceDir
  #define SourceDir "."
#endif
#ifndef OutDir
  #define OutDir "."
#endif

[Setup]
AppId={{8F6A5E7C-2E7B-4A9E-9A41-2C6D7B6E8A10}
AppName=Agy-Daddy Launcher
AppVersion={#AppVersion}
AppVerName=Agy-Daddy Launcher {#AppVersion}
AppPublisher=Agy-Daddy
AppPublisherURL=https://github.com/agy-daddy/agy-daddy
AppSupportURL=https://github.com/agy-daddy/agy-daddy/issues
DefaultDirName={localappdata}\AgyDaddy\Launcher
DefaultGroupName=Agy-Daddy
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir={#OutDir}
OutputBaseFilename=agy-daddy-launcher-windows-setup
SetupIconFile={#SourceDir}\agy-daddy-launcher.ico
UninstallDisplayIcon={app}\agy-daddy-launcher.ico
UninstallDisplayName=Agy-Daddy Launcher
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#SourceDir}\Agy-Daddy-Launcher.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\Agy-Daddy-Launcher.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\install-and-launch.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\install.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\agy-daddy-launcher.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\README.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Agy-Daddy Launcher"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Agy-Daddy-Launcher.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\agy-daddy-launcher.ico"
Name: "{group}\Agy-Daddy Launcher (Terminal)"; Filename: "{app}\Agy-Daddy-Launcher.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\agy-daddy-launcher.ico"
Name: "{group}\Uninstall Agy-Daddy Launcher"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Agy-Daddy Launcher"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\Agy-Daddy-Launcher.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\agy-daddy-launcher.ico"; Tasks: desktopicon

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\Agy-Daddy-Launcher.vbs"""; WorkingDir: "{app}"; Description: "Launch Agy-Daddy now"; Flags: nowait postinstall skipifsilent
