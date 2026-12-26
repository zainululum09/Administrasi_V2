' Menjalankan server KasSekolah secara diam (tanpa jendela CMD) di latar belakang
Option Explicit

Dim fso, shell, scriptDir, appRoot, bundleDir, dataRoot, dataDir, logFile, env, cmd, http, isRunning
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
appRoot = fso.GetParentFolderName(scriptDir)
bundleDir = appRoot & "\app-bundle"
dataRoot = shell.ExpandEnvironmentStrings("%APPDATA%") & "\KasSekolah"
dataDir = dataRoot & "\data"
logFile = dataRoot & "\server.log"

' Cek apakah server sudah berjalan di port 3847
isRunning = False
On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 1000, 1000, 1000, 1000
http.Open "GET", "http://127.0.0.1:3847/api/health", False
http.Send
If Err.Number = 0 And http.Status = 200 Then
  isRunning = True
End If
Err.Clear
On Error GoTo 0

If isRunning Then
  WScript.Quit 0
End If

' Pastikan folder data lokal tersedia
If Not fso.FolderExists(dataRoot) Then
  fso.CreateFolder dataRoot
End If
If Not fso.FolderExists(dataDir) Then
  fso.CreateFolder dataDir
End If

' Konfigurasi environment proses lokal (mode produksi tanpa label bantu)
Set env = shell.Environment("PROCESS")
env("NODE_ENV") = "production"
env("PORT") = "3847"
env("DATA_DIR") = dataDir

shell.CurrentDirectory = bundleDir
cmd = "cmd /c node server.mjs >> """ & logFile & """ 2>&1"
shell.Run cmd, 0, False
