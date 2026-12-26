' Menjalankan server KasSekolah secara diam (tanpa jendela CMD) di latar belakang
Option Explicit

Dim fso, shell, scriptDir, appRoot, bundleDir, docsDir, defaultDbDir, dbDir
Dim dataRoot, logFile, queueCfgPath, cfgFile, nodeExe, cmd, env, http, isRunning

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
appRoot = fso.GetParentFolderName(scriptDir)
bundleDir = appRoot & "\app-bundle"
docsDir = shell.SpecialFolders("MyDocuments")
defaultDbDir = docsDir & "\KasSekolah\data"
dataRoot = shell.ExpandEnvironmentStrings("%APPDATA%") & "\KasSekolah"
logFile = dataRoot & "\server.log"

Sub EnsureFolder(folderPath)
  Dim cleanPath, parentPath
  cleanPath = Trim(folderPath)
  If Len(cleanPath) = 0 Then Exit Sub
  If Right(cleanPath, 1) = "\" Then cleanPath = Left(cleanPath, Len(cleanPath) - 1)
  If fso.FolderExists(cleanPath) Then Exit Sub
  parentPath = fso.GetParentFolderName(cleanPath)
  If Len(parentPath) > 0 And parentPath <> cleanPath Then
    EnsureFolder parentPath
  End If
  On Error Resume Next
  If Not fso.FolderExists(cleanPath) Then
    fso.CreateFolder cleanPath
  End If
  Err.Clear
  On Error GoTo 0
End Sub

Sub WriteLog(msg)
  Dim f
  On Error Resume Next
  EnsureFolder dataRoot
  Set f = fso.OpenTextFile(logFile, 8, True)
  If Err.Number = 0 Then
    f.WriteLine "[" & Now() & "] " & msg
    f.Close
  End If
  Err.Clear
  On Error GoTo 0
End Sub

Function FindNodeExe()
  Dim candidates, c, execObj, line
  candidates = Array( _
    appRoot & "\runtime\node.exe", _
    shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe", _
    shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\nodejs\node.exe", _
    shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\nodejs\node.exe", _
    shell.ExpandEnvironmentStrings("%NVM_SYMLINK%") & "\node.exe" _
  )
  For Each c In candidates
    If Len(c) > 9 And InStr(c, "%") = 0 Then
      If fso.FileExists(c) Then
        FindNodeExe = c
        Exit Function
      End If
    End If
  Next

  On Error Resume Next
  Set execObj = shell.Exec("cmd.exe /c where node")
  If Err.Number = 0 Then
    Do While Not execObj.StdOut.AtEndOfStream
      line = Trim(execObj.StdOut.ReadLine())
      If Len(line) > 0 And fso.FileExists(line) Then
        FindNodeExe = line
        Exit Function
      End If
    Loop
  End If
  Err.Clear
  On Error GoTo 0

  FindNodeExe = ""
End Function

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

' Tentukan direktori database SQLite (default: Documents\KasSekolah\data)
dbDir = defaultDbDir
queueCfgPath = appRoot & "\queue-dir.cfg"
If fso.FileExists(queueCfgPath) Then
  On Error Resume Next
  Set cfgFile = fso.OpenTextFile(queueCfgPath, 1, False)
  If Err.Number = 0 Then
    Dim rawCfg
    rawCfg = Trim(cfgFile.ReadLine())
    cfgFile.Close
    ' Hapus BOM UTF-8 jika ada
    If Len(rawCfg) > 0 And AscW(Left(rawCfg, 1)) = &HFEFF Then
      rawCfg = Mid(rawCfg, 2)
    End If
    rawCfg = Replace(Replace(rawCfg, vbCr, ""), vbLf, "")
    rawCfg = Trim(rawCfg)
    If Len(rawCfg) > 0 Then
      dbDir = rawCfg
    End If
  End If
  Err.Clear
  On Error GoTo 0
End If

EnsureFolder dataRoot
EnsureFolder dbDir

If Not fso.FileExists(bundleDir & "\server.mjs") Then
  WriteLog "ERROR: server.mjs tidak ditemukan di " & bundleDir
  WScript.Quit 1
End If

nodeExe = FindNodeExe()
If Len(nodeExe) = 0 Then
  WriteLog "ERROR: node.exe tidak ditemukan. Pastikan Node.js 20 LTS atau 22 LTS sudah terpasang."
  WScript.Quit 1
End If

' Konfigurasi environment proses lokal (mode produksi tanpa label bantu)
Set env = shell.Environment("PROCESS")
env("NODE_ENV") = "production"
env("PORT") = "3847"
env("DATA_DIR") = dbDir
env("SQLITE_QUEUE_DIR") = dbDir

WriteLog "Starting KasSekolah server... node=" & nodeExe & " | bundle=" & bundleDir & " | db_dir=" & dbDir

shell.CurrentDirectory = bundleDir
' Format quoting ganda resmi Microsoft untuk cmd.exe /c jika path mengandung spasi
cmd = "cmd.exe /c """"" & nodeExe & """ """ & bundleDir & "\server.mjs"" >> """ & logFile & """ 2>&1"""
shell.Run cmd, 0, False
