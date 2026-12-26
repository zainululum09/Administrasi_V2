; Installer Windows Mode Browser + Auto-Start Server (Inno Setup 6)
; Versi 2.0.0 — Aplikasi dibuka lewat browser default (http://127.0.0.1:3847)
; Server Node.js otomatis berjalan di latar belakang saat Windows startup.

#define AppName "KasSekolah"
#define AppVersion "2.0.0"
#define AppPublisher "KasSekolah"
#define AppURL "http://127.0.0.1:3847"

[Setup]
AppId={{7E8C1B2A-4D5F-4A9E-9C3B-2F1E8D7A6B5C}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={localappdata}\{#AppName}
DefaultGroupName={#AppName}
PrivilegesRequired=lowest
OutputDir=release
OutputBaseFilename=KasSekolah-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
UninstallDisplayName={#AppName} v{#AppVersion} (Mode Browser)

[Languages]
Name: "indonesian"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Buat ikon shortcut {#AppName} di Desktop"; GroupDescription: "Shortcut:"
Name: "autostart"; Description: "Jalankan server {#AppName} otomatis saat Windows mulai (direkomendasikan)"; GroupDescription: "Layanan Lokal:"

[Files]
Source: "app-bundle\*"; DestDir: "{app}\app-bundle"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: ".env"
Source: "scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion

[Icons]
; Shortcut untuk membuka aplikasi lewat browser
Name: "{group}\{#AppName}"; Filename: "{app}\scripts\open-kassekolah.bat"; Comment: "Buka KasSekolah di browser"
Name: "{group}\Hentikan Server {#AppName}"; Filename: "{app}\scripts\stop-server.bat"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\scripts\open-kassekolah.bat"; Tasks: desktopicon; Comment: "Buka KasSekolah di browser"

; Auto-start server secara diam saat Windows mulai (Startup folder pengguna)
Name: "{userstartup}\{#AppName} Server"; Filename: "wscript.exe"; Parameters: """{app}\scripts\start-server-hidden.vbs"""; WorkingDir: "{app}\scripts"; Tasks: autostart

[Run]
; Hentikan versi lama jika sedang berjalan sebelum menyalakan versi baru
Filename: "{app}\scripts\stop-server.bat"; Flags: runhidden waituntilterminated
; Jalankan server di latar belakang setelah selesai instalasi
Filename: "wscript.exe"; Parameters: """{app}\scripts\start-server-hidden.vbs"""; Flags: nowait runhidden
; Opsi langsung buka di browser
Filename: "{app}\scripts\open-kassekolah.bat"; Description: "Buka {#AppName} di browser sekarang"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\scripts\stop-server.bat"; Flags: runhidden; RunOnceId: "StopKasSekolah"

[Code]
var
  QueueDirPage: TInputDirWizardPage;

function IsNodeInstalled(): Boolean;
var
  ResultCode: Integer;
begin
  Result := Exec('cmd.exe', '/c node --version', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
end;

function InitializeSetup(): Boolean;
begin
  Result := True;
  if not IsNodeInstalled() then
  begin
    MsgBox('Node.js (versi 20 LTS atau 22 LTS) belum ditemukan di komputer ini.' + #13#10 +
           'Silakan instal Node.js terlebih dahulu dari https://nodejs.org, lalu jalankan ulang installer ini.',
           mbError, MB_OK);
    Result := False;
  end;
end;

procedure InitializeWizard();
begin
  QueueDirPage := CreateInputDirPage(
    wpSelectTasks,
    'Direktori Database Antrean SQLite',
    'Pilih folder tempat file antrean sinkronisasi (sync_queue.sqlite) disimpan.',
    'Folder ini digunakan khusus untuk antrean sinkronisasi SQLite agar terpisah dari file JSON dan tetap aman saat pembaruan aplikasi.',
    False,
    'KasSekolah'
  );
  QueueDirPage.Add('Folder SQLite Antrean:');
  QueueDirPage.Values[0] := ExpandConstant('{userappdata}\KasSekolah\data');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  QueueDir: String;
begin
  if CurStep = ssPostInstall then
  begin
    QueueDir := Trim(QueueDirPage.Values[0]);
    if QueueDir = '' then
      QueueDir := ExpandConstant('{userappdata}\KasSekolah\data');
    ForceDirectories(QueueDir);
    SaveStringToFile(ExpandConstant('{app}\queue-dir.cfg'), QueueDir, False);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    // Database lokal & file sync_queue.sqlite sengaja dipertahankan agar tidak hilang saat update/install ulang.
  end;
end;
