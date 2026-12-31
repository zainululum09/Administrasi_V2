; Installer Windows Mode Browser + Auto-Start Server (Inno Setup 6)
; Versi 2.0.0 — Standalone (node.exe sudah disertakan, TIDAK perlu instal Node.js di PC target)
; Aplikasi dibuka lewat browser default (http://127.0.0.1:3847)
; Server otomatis berjalan diam di latar belakang saat Windows startup.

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
SetupIconFile=kassekolah.ico
UninstallDisplayIcon={app}\kassekolah.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
UninstallDisplayName={#AppName} v{#AppVersion} (Mode Browser)

[Languages]
Name: "indonesian"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Buat ikon shortcut {#AppName} di Desktop"; GroupDescription: "Shortcut:"
Name: "autostart"; Description: "Jalankan server {#AppName} otomatis di latar belakang saat Windows mulai (direkomendasikan)"; GroupDescription: "Layanan Lokal:"

[Files]
Source: "kassekolah.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "runtime\node.exe"; DestDir: "{app}\runtime"; Flags: ignoreversion
Source: "app-bundle\*"; DestDir: "{app}\app-bundle"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: ".env"
; Salin .env bawaan build hanya jika belum ada di PC target agar pengaturan pasca-instalasi tidak tertimpa saat update
Source: "app-bundle\.env"; DestDir: "{app}\app-bundle"; Flags: onlyifdoesntexist skipifsourcedoesntexist uninsneveruninstall
Source: "scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion

[Icons]
; Shortcut untuk membuka aplikasi lewat browser (tanpa jendela CMD hitam)
Name: "{group}\{#AppName}"; Filename: "wscript.exe"; Parameters: "//B ""{app}\scripts\open-kassekolah.vbs"""; WorkingDir: "{app}\scripts"; IconFilename: "{app}\kassekolah.ico"; Comment: "Buka KasSekolah di browser"
Name: "{group}\Hentikan Server {#AppName}"; Filename: "{app}\scripts\stop-server.bat"; IconFilename: "{app}\kassekolah.ico"
Name: "{group}\Jalankan Server (Debug)"; Filename: "{app}\scripts\run-server.bat"; IconFilename: "{app}\kassekolah.ico"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "wscript.exe"; Parameters: "//B ""{app}\scripts\open-kassekolah.vbs"""; WorkingDir: "{app}\scripts"; IconFilename: "{app}\kassekolah.ico"; Tasks: desktopicon; Comment: "Buka KasSekolah di browser"

; Auto-start server secara diam di latar belakang saat Windows mulai (Startup folder pengguna)
Name: "{userstartup}\{#AppName} Server"; Filename: "wscript.exe"; Parameters: "//B ""{app}\scripts\start-server-hidden.vbs"""; WorkingDir: "{app}\scripts"; IconFilename: "{app}\kassekolah.ico"; Tasks: autostart

[Run]
; Hentikan versi lama jika sedang berjalan sebelum menyalakan versi baru
Filename: "{app}\scripts\stop-server.bat"; Flags: runhidden waituntilterminated
; Opsi langsung menyalakan server & buka di browser (jika tidak dicentang, server tetap bisa dinyalakan dari shortcut)
Filename: "wscript.exe"; Parameters: "//B ""{app}\scripts\open-kassekolah.vbs"""; Description: "Buka {#AppName} di browser sekarang"; WorkingDir: "{app}\scripts"; Flags: nowait postinstall skipifsilent
; Jika instalasi silent, nyalakan server diam-diam di latar belakang
Filename: "wscript.exe"; Parameters: "//B ""{app}\scripts\start-server-hidden.vbs"""; WorkingDir: "{app}\scripts"; Flags: nowait runhidden skipifnotsilent

[UninstallRun]
Filename: "{app}\scripts\stop-server.bat"; Flags: runhidden; RunOnceId: "StopKasSekolah"

[Code]
var
  QueueDirPage: TInputDirWizardPage;

procedure InitializeWizard();
begin
  QueueDirPage := CreateInputDirPage(
    wpSelectTasks,
    'Direktori Database SQLite',
    'Pilih folder tempat database KasSekolah (kassekolah.sqlite & sync_queue.sqlite) disimpan.',
    'Folder default berada di Documents\KasSekolah\data agar mudah dibackup dan tetap aman saat pembaruan atau install ulang aplikasi.',
    False,
    'KasSekolah'
  );
  QueueDirPage.Add('Folder Database SQLite:');
  QueueDirPage.Values[0] := ExpandConstant('{userdocs}\KasSekolah\data');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  QueueDir: String;
begin
  if CurStep = ssPostInstall then
  begin
    QueueDir := Trim(QueueDirPage.Values[0]);
    if QueueDir = '' then
      QueueDir := ExpandConstant('{userdocs}\KasSekolah\data');
    ForceDirectories(QueueDir);
    SaveStringToFile(ExpandConstant('{app}\queue-dir.cfg'), QueueDir, False);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
  begin
    // Database SQLite (kassekolah.sqlite & sync_queue.sqlite) sengaja dipertahankan agar tidak hilang saat update/install ulang.
  end;
end;
