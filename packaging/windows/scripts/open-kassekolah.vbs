' Launcher diam tanpa jendela CMD untuk membuka KasSekolah di browser default
Option Explicit

Dim fso, shell, scriptDir, dataRoot, logFile, url, tries, maxTries

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
dataRoot = shell.ExpandEnvironmentStrings("%APPDATA%") & "\KasSekolah"
logFile = dataRoot & "\server.log"
url = "http://127.0.0.1:3847"

Function IsServerReady()
  Dim http
  IsServerReady = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 1000, 1000, 1000, 1000
  http.Open "GET", url & "/api/health", False
  http.Send
  If Err.Number = 0 And http.Status = 200 Then
    IsServerReady = True
  End If
  Err.Clear
  On Error GoTo 0
End Function

If IsServerReady() Then
  shell.Run url, 1, False
  WScript.Quit 0
End If

' Jalankan server di latar belakang secara diam
shell.Run "wscript.exe //B """ & scriptDir & "\start-server-hidden.vbs""", 0, False

maxTries = 50 ' 50 x 500ms = 25 detik
For tries = 1 To maxTries
  WScript.Sleep 500
  If IsServerReady() Then
    shell.Run url, 1, False
    WScript.Quit 0
  End If
Next

MsgBox "Server lokal KasSekolah gagal aktif dalam 25 detik." & vbCrLf & vbCrLf & _
       "Pastikan Node.js (versi 20 LTS / 22 LTS) terpasang dan port 3847 tidak dipakai aplikasi lain." & vbCrLf & _
       "Periksa detail error di:" & vbCrLf & logFile, _
       16, "KasSekolah — Server Gagal Berjalan"
WScript.Quit 1
